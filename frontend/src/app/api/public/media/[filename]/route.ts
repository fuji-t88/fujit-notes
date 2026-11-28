import { NextRequest, NextResponse } from "next/server";

type Context = {
  params: Promise<{ filename: string }>;
};

export async function GET(_request: NextRequest, context: Context) {
  const { filename } = await context.params;

  if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) {
    return new NextResponse(null, { status: 404 });
  }

  const baseUrl = process.env.FUJIT_NOTES_API_BASE_URL;
  if (!baseUrl) {
    return new NextResponse(null, { status: 503 });
  }

  try {
    const upstream = await fetch(
      `${baseUrl.replace(/\/+$/, "")}/api/public/media/${filename}`,
      { cache: "no-store", redirect: "manual" },
    );

    if (!upstream.ok || !upstream.body) {
      return new NextResponse(null, {
        status: upstream.status === 404 ? 404 : 502,
      });
    }

    const contentType =
      filename.endsWith(".jpg") ? "image/jpeg" :
      filename.endsWith(".png") ? "image/png" : "image/webp";

    // An image never inherits a content-type from the upstream server.
    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
