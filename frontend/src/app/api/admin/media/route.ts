import { NextRequest, NextResponse } from "next/server";

const MAX_BYTES = 5 * 1024 * 1024;
const COOKIE_NAME = "FujitNotes.Admin";

function error(message: string, status: number) {
  return NextResponse.json(
    { message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");

  if (!origin || origin !== (process.env.FUJIT_NOTES_PUBLIC_ORIGIN ?? request.nextUrl.origin)) {
    return error("許可されていないリクエストです。", 403);
  }

  const cookie = request.cookies.get(COOKIE_NAME)?.value;
  if (!cookie) {
    return error("ログインが必要です。", 401);
  }

  const baseUrl = process.env.FUJIT_NOTES_API_BASE_URL;
  if (!baseUrl) {
    return error("記事APIが設定されていません。", 503);
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
    return error("画像アップロード形式が不正です。", 415);
  }

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > 6 * 1024 * 1024) {
    return error("画像は5MBまでです。", 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error("画像データを読み取れませんでした。", 400);
  }

  const file = form.get("file");

  if (!(file instanceof File) || file.size === 0 || file.size > MAX_BYTES) {
    return error("5MB以下の画像を選択してください。", 400);
  }

  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return error("JPEG・PNG・WebPのみアップロードできます。", 415);
  }

  const upstreamForm = new FormData();
  upstreamForm.set("file", file, file.name);

  try {
    const upstream = await fetch(
      `${baseUrl.replace(/\/+$/, "")}/api/admin/media`,
      {
        method: "POST",
        headers: { Cookie: `${COOKIE_NAME}=${encodeURIComponent(cookie)}` },
        body: upstreamForm,
        cache: "no-store",
      },
    );

    if (!upstream.ok) {
      return error(
        upstream.status === 401
          ? "ログインが必要です。"
          : "画像をアップロードできませんでした。",
        upstream.status,
      );
    }

    const result: unknown = await upstream.json();

    if (
      typeof result !== "object" ||
      result === null ||
      !("url" in result) ||
      typeof result.url !== "string" ||
      !/^\/api\/public\/media\/[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(result.url)
    ) {
      return error("アップロード結果を確認できませんでした。", 502);
    }

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return error("画像APIへの接続に失敗しました。", 502);
  }
}
