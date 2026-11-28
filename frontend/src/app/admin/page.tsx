
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

type AdminUser = {
  authenticated: boolean;
  username: string;
};

type ArticleSummary = {
  status: string;
};

type ArticleCounts = {
  total: number;
  draft: number;
  published: number;
  archived: number;
};

function countArticles(articles: ArticleSummary[]): ArticleCounts {
  return articles.reduce<ArticleCounts>(
    (counts, article) => {
      counts.total += 1;
      switch (article.status.toLowerCase()) {
        case "draft":
          counts.draft += 1;
          break;
        case "published":
          counts.published += 1;
          break;
        case "archived":
          counts.archived += 1;
          break;
      }
      return counts;
    },
    { total: 0, draft: 0, published: 0, archived: 0 },
  );
}

export default function AdminPage() {
  const router = useRouter();

  const [user, setUser] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");
  const [counts, setCounts] = useState<ArticleCounts | null>(null);
  const [summaryError, setSummaryError] = useState("");

  useEffect(() => {
    let active = true;

    async function checkAuthentication() {
      try {
        const response = await fetch("/api/admin/auth/me", {
          cache: "no-store",
          credentials: "same-origin",
        });

        if (response.status === 401 || response.status === 403) {
          router.replace("/admin/login");
          return;
        }

        if (!response.ok) {
          throw new Error("認証状態を確認できませんでした。");
        }

        const data = (await response.json()) as AdminUser;

        if (!data.authenticated) {
          router.replace("/admin/login");
          return;
        }

        if (active) {
          setUser(data);
        }

        // Summary fetch is optional: keep navigation usable even if it fails.
        try {
          const articlesResponse = await fetch("/api/admin/articles", {
            cache: "no-store",
            credentials: "same-origin",
          });

          if (!articlesResponse.ok) {
            throw new Error("記事情報を取得できませんでした。");
          }

          const articles: unknown = await articlesResponse.json();
          if (
            !Array.isArray(articles) ||
            !articles.every(
              (item): item is ArticleSummary =>
                typeof item === "object" &&
                item !== null &&
                "status" in item &&
                typeof item.status === "string",
            )
          ) {
            throw new Error("記事データの形式が不正です。");
          }

          if (active) {
            setCounts(countArticles(articles));
          }
        } catch {
          if (active) {
            setSummaryError("記事件数を取得できませんでした。");
          }
        }
      } catch {
        if (active) {
          setError("認証状態の確認に失敗しました。");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void checkAuthentication();

    return () => {
      active = false;
    };
  }, [router]);

  async function handleLogout() {
    setLoggingOut(true);
    setError("");

    try {
      const response = await fetch("/api/admin/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });

      if (!response.ok) {
        throw new Error("ログアウトできませんでした。");
      }

      router.replace("/admin/login");
      router.refresh();
    } catch {
      setError("ログアウトに失敗しました。");
    } finally {
      setLoggingOut(false);
    }
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-16">
        <p>認証状態を確認しています...</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-16">
        <p role="alert">
          {error || "ログイン画面へ移動します..."}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <div className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-orange-600">
            FUJIT NOTES / ADMIN
          </p>

          <h1 className="mt-2 text-3xl font-bold text-gray-900">
            管理者ダッシュボード
          </h1>

          <p className="mt-3 text-gray-600">
            ようこそ、{user.username} さん
          </p>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="rounded-lg border border-gray-300 px-5 py-3 font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50"
        >
          {loggingOut ? "ログアウト中..." : "ログアウト"}
        </button>
      </div>

      {error && (
        <p role="alert" className="mb-6 text-red-600">
          {error}
        </p>
      )}

      <section aria-labelledby="article-stats-title" className="mb-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="article-stats-title" className="text-lg font-bold text-gray-900">
            記事の状況
          </h2>
          {summaryError && (
            <p role="status" className="text-sm text-amber-700">
              {summaryError}
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: "記事合計", value: counts?.total },
            { label: "下書き", value: counts?.draft },
            { label: "公開中", value: counts?.published },
            { label: "非公開", value: counts?.archived },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-gray-200 bg-white p-5"
            >
              <p className="text-sm text-gray-600">{item.label}</p>
              <p className="mt-2 text-3xl font-bold tabular-nums text-gray-900">
                {item.value ?? "—"}
              </p>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-2">
        <section className="flex flex-col rounded-xl border border-gray-200 bg-white p-6">
          <h2 className="text-xl font-bold text-gray-900">
            記事管理
          </h2>
          <p className="mt-3 flex-1 text-gray-600">
            下書きの編集、公開・非公開の切り替え、公開記事の確認ができます。
          </p>
          <Link
            href="/admin/articles"
            className="mt-6 inline-flex w-fit rounded-lg border border-orange-500 px-5 py-3 font-semibold text-orange-700 transition hover:bg-orange-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
          >
            記事一覧を開く
          </Link>
        </section>

        <section className="flex flex-col rounded-xl border border-gray-200 bg-white p-6">
          <h2 className="text-xl font-bold text-gray-900">
            新規記事
          </h2>
          <p className="mt-3 flex-1 text-gray-600">
            見出しやコードブロック、画像を使って記事を書き、下書き保存できます。
          </p>
          <Link
            href="/admin/articles/new"
            className="mt-6 inline-flex w-fit rounded-lg bg-orange-500 px-5 py-3 font-semibold text-white transition hover:bg-orange-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
          >
            ＋ 新しい記事を書く
          </Link>
        </section>
      </div>
    </main>
  );
}
