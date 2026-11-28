using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SkiaSharp;

namespace FujitNotes.Api.Controllers;

/// <summary>
/// Stores article images outside wwwroot and serves only generated image names.
/// Uploaded images have public, unguessable URLs; do not upload private pictures.
/// </summary>
[ApiController]
[Route("api")]
public sealed class ArticleMediaController : ControllerBase
{
    private const long MaxImageBytes = 5 * 1024 * 1024;
    private const int MaxDimension = 12000;
    private const long MaxPixels = 40_000_000;
    private readonly IWebHostEnvironment _environment;
    private readonly IConfiguration _configuration;

    public ArticleMediaController(
        IWebHostEnvironment environment,
        IConfiguration configuration)
    {
        _environment = environment;
        _configuration = configuration;
    }

    [HttpPost("admin/media")]
    [Authorize(Roles = "Admin")]
    [RequestSizeLimit(6 * 1024 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = 6 * 1024 * 1024)]
    public async Task<IActionResult> Upload(
        [FromForm] IFormFile? file,
        CancellationToken cancellationToken)
    {
        if (file is null || file.Length == 0 || file.Length > MaxImageBytes)
        {
            return BadRequest(new { message = "5MB以下の画像を選択してください。" });
        }

        var directory = GetMediaDirectory();
        if (directory is null)
        {
            return StatusCode(503, new { message = "画像保存先が未設定です。" });
        }

        byte[] bytes;
        try
        {
            await using var input = file.OpenReadStream();
            await using var buffer = new MemoryStream();
            await input.CopyToAsync(buffer, cancellationToken);
            if (buffer.Length == 0 || buffer.Length > MaxImageBytes)
            {
                return BadRequest(new { message = "画像容量が不正です。" });
            }
            bytes = buffer.ToArray();
        }
        catch (IOException)
        {
            return BadRequest(new { message = "画像を読み取れませんでした。" });
        }

        // Decode and re-encode, never persist the original bytes or metadata.
        string extension;
        byte[] encoded;
        using (var inputStream = new SKMemoryStream(bytes))
        using (var codec = SKCodec.Create(inputStream))
        {
            if (codec is null)
            {
                return BadRequest(new { message = "画像を読み取れませんでした。" });
            }

            extension = codec.EncodedFormat switch
            {
                SKEncodedImageFormat.Jpeg => "jpg",
                SKEncodedImageFormat.Png => "png",
                SKEncodedImageFormat.Webp => "webp",
                _ => string.Empty
            };

            if (extension.Length == 0)
            {
                return BadRequest(new { message = "JPEG・PNG・WebP画像のみ対応しています。" });
            }

            var width = codec.Info.Width;
            var height = codec.Info.Height;
            if (width < 1 || width > MaxDimension ||
                height < 1 || height > MaxDimension ||
                (long)width * height > MaxPixels ||
                codec.FrameCount > 1)
            {
                return BadRequest(new { message = "画像のサイズまたはフレーム数が不正です。" });
            }

            using var bitmap = SKBitmap.Decode(bytes);
            if (bitmap is null)
            {
                return BadRequest(new { message = "画像データが破損しています。" });
            }

            using var image = SKImage.FromBitmap(bitmap);
            var imageFormat = extension switch
            {
                "jpg" => SKEncodedImageFormat.Jpeg,
                "png" => SKEncodedImageFormat.Png,
                _ => SKEncodedImageFormat.Webp
            };

            using var cleanData = image.Encode(imageFormat, 85);
            if (cleanData is null || cleanData.Size == 0 ||
                cleanData.Size > MaxImageBytes)
            {
                return BadRequest(new { message = "変換後の画像容量が5MBを超えています。" });
            }

            encoded = cleanData.ToArray();
        }

        Directory.CreateDirectory(directory);
        var filename = $"{Guid.NewGuid():N}.{extension}";
        var destination = Path.Combine(directory, filename);

        try
        {
            await using var output = new FileStream(
                destination, FileMode.CreateNew, FileAccess.Write,
                FileShare.None, 81920, useAsync: true);
            await output.WriteAsync(encoded, cancellationToken);
        }
        catch
        {
            if (System.IO.File.Exists(destination))
            {
                System.IO.File.Delete(destination);
            }
            throw;
        }

        Response.Headers.CacheControl = "no-store";
        return Ok(new { url = $"/api/public/media/{filename}" });
    }

    [HttpGet("public/media/{filename}")]
    [AllowAnonymous]
    public IActionResult Download(string filename)
    {
        if (!Regex.IsMatch(
                filename, @"\A[a-f0-9]{32}\.(?:jpg|png|webp)\z",
                RegexOptions.CultureInvariant))
        {
            return NotFound();
        }

        var directory = GetMediaDirectory();
        if (directory is null)
        {
            return NotFound();
        }

        var path = Path.Combine(directory, filename);
        if (!System.IO.File.Exists(path))
        {
            return NotFound();
        }

        var contentType = Path.GetExtension(filename) switch
        {
            ".jpg" => "image/jpeg",
            ".png" => "image/png",
            ".webp" => "image/webp",
            _ => "application/octet-stream"
        };

        Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return PhysicalFile(path, contentType);
    }

    private string? GetMediaDirectory()
    {
        var configured = _configuration["Media:StoragePath"];
        if (!string.IsNullOrWhiteSpace(configured))
        {
            return Path.IsPathFullyQualified(configured) ? configured : null;
        }

        return _environment.IsDevelopment()
            ? Path.Combine(_environment.ContentRootPath, ".fujit-media")
            : null;
    }

}
