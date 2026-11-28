using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.Formats;
using SixLabors.ImageSharp.Formats.Jpeg;
using SixLabors.ImageSharp.Formats.Png;
using SixLabors.ImageSharp.Formats.Webp;
using SixLabors.ImageSharp.Processing;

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

        // Verify the complete image and write a fresh encoding, not the
        // uploaded bytes. This strips metadata and embedded extra content.
        string extension;
        byte[] encoded;
        try
        {
            var format = Image.DetectFormat(bytes);
            extension = format.Name.ToUpperInvariant() switch
            {
                "JPEG" => "jpg",
                "PNG" => "png",
                "WEBP" => "webp",
                _ => string.Empty
            };

            if (extension.Length == 0)
            {
                return BadRequest(new { message = "JPEG・PNG・WebP画像のみ対応しています。" });
            }

            var info = Image.Identify(bytes);
            if (info is null || info.Width is < 1 or > MaxDimension ||
                info.Height is < 1 or > MaxDimension ||
                (long)info.Width * info.Height > MaxPixels)
            {
                return BadRequest(new { message = "画像の縦横サイズが大きすぎます。" });
            }

            using var image = Image.Load(bytes);
            if (image.Frames.Count != 1)
            {
                return BadRequest(new { message = "アニメーション画像には対応していません。" });
            }

            image.Mutate(context => context.AutoOrient());
            image.Metadata.ExifProfile = null;
            image.Metadata.IccProfile = null;
            image.Metadata.IptcProfile = null;
            image.Metadata.XmpProfile = null;
            image.Metadata.CicpProfile = null;

            IImageEncoder encoder = extension switch
            {
                "jpg" => new JpegEncoder { Quality = 85, SkipMetadata = true },
                "png" => new PngEncoder { SkipMetadata = true },
                _ => new WebpEncoder { Quality = 85, SkipMetadata = true }
            };

            await using var cleanStream = new MemoryStream();
            await image.SaveAsync(cleanStream, encoder, cancellationToken);
            if (cleanStream.Length == 0 || cleanStream.Length > MaxImageBytes)
            {
                return BadRequest(new { message = "画像変換後の容量が5MBを超えました。" });
            }

            encoded = cleanStream.ToArray();
        }
        catch (UnknownImageFormatException)
        {
            return BadRequest(new { message = "画像形式が不正です。" });
        }
        catch (InvalidImageContentException)
        {
            return BadRequest(new { message = "画像が破損しているか不正な形式です。" });
        }
        catch (NotSupportedException)
        {
            return BadRequest(new { message = "この画像は処理できません。" });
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
