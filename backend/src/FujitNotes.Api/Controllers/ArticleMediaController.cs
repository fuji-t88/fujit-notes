using System.Buffers.Binary;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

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

        var extension = DetectImageExtension(bytes);
        if (extension is null)
        {
            return BadRequest(new { message = "JPEG・PNG・WebP画像のみ対応しています。" });
        }

        Directory.CreateDirectory(directory);

        var filename = $"{Guid.NewGuid():N}.{extension}";
        var destination = Path.Combine(directory, filename);

        try
        {
            await using var output = new FileStream(
                destination, FileMode.CreateNew, FileAccess.Write,
                FileShare.None, 81920, useAsync: true);
            await output.WriteAsync(bytes, cancellationToken);
        }
        catch
        {
            System.IO.File.Delete(destination);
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

    // Lightweight format/size checks; a future hardening step should decode
    // and re-encode images to strip metadata and reject malformed payloads.
    private static string? DetectImageExtension(byte[] bytes)
    {
        var span = bytes.AsSpan();
        if (span.Length >= 33 &&
            span[..8].SequenceEqual(new byte[]
                { 137, 80, 78, 71, 13, 10, 26, 10 }) &&
            span.Slice(12, 4).SequenceEqual("IHDR"u8) &&
            BinaryPrimitives.ReadUInt32BigEndian(span.Slice(8, 4)) == 13 &&
            ValidDimensions(
                BinaryPrimitives.ReadUInt32BigEndian(span.Slice(16, 4)),
                BinaryPrimitives.ReadUInt32BigEndian(span.Slice(20, 4))) &&
            span[^8..].SequenceEqual(new byte[] { 73, 69, 78, 68, 174, 66, 96, 130 }))
        {
            return "png";
        }

        if (span.Length >= 8 &&
            span[0] == 0xff && span[1] == 0xd8 &&
            span[^2] == 0xff && span[^1] == 0xd9 &&
            HasValidJpegDimensions(span))
        {
            return "jpg";
        }

        if (span.Length >= 30 &&
            span.Slice(0, 4).SequenceEqual("RIFF"u8) &&
            span.Slice(8, 4).SequenceEqual("WEBP"u8) &&
            BinaryPrimitives.ReadUInt32LittleEndian(span.Slice(4, 4)) ==
                (uint)(span.Length - 8) &&
            (span.Slice(12, 4).SequenceEqual("VP8 "u8) ||
             span.Slice(12, 4).SequenceEqual("VP8L"u8) ||
             span.Slice(12, 4).SequenceEqual("VP8X"u8)))
        {
            return "webp";
        }

        return null;
    }

    private static bool HasValidJpegDimensions(ReadOnlySpan<byte> data)
    {
        var offset = 2;
        while (offset + 4 < data.Length)
        {
            if (data[offset] != 0xff)
            {
                return false;
            }

            while (offset < data.Length && data[offset] == 0xff)
            {
                offset++;
            }

            if (offset >= data.Length)
            {
                return false;
            }

            var marker = data[offset++];
            if (marker == 0xda) // Start of scan
            {
                return false; // A usable SOF marker must precede SOS.
            }

            if (marker is 0xd8 or 0xd9 or >= 0xd0 and <= 0xd7)
            {
                continue;
            }

            if (offset + 2 > data.Length)
            {
                return false;
            }

            var length = BinaryPrimitives.ReadUInt16BigEndian(data.Slice(offset, 2));
            if (length < 2 || offset + length > data.Length)
            {
                return false;
            }

            if (marker is 0xc0 or 0xc1 or 0xc2 or 0xc3 or
                0xc5 or 0xc6 or 0xc7 or 0xc9 or 0xca or
                0xcb or 0xcd or 0xce or 0xcf)
            {
                if (length < 7)
                {
                    return false;
                }

                var height = BinaryPrimitives.ReadUInt16BigEndian(
                    data.Slice(offset + 3, 2));
                var width = BinaryPrimitives.ReadUInt16BigEndian(
                    data.Slice(offset + 5, 2));
                return ValidDimensions(width, height);
            }

            offset += length;
        }

        return false;
    }

    private static bool ValidDimensions(uint width, uint height) =>
        width is > 0 and <= MaxDimension &&
        height is > 0 and <= MaxDimension &&
        (ulong)width * height <= 40_000_000;
}
