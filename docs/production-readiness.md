# Fujit Notes — ConoHa VPS 本番公開チェックリスト

本書は **本番へコマンドを実行する前の準備と手順** です。GitHub Actions上での検証はVPSへのデプロイを意味しません。

## 1. デプロイ前の必須条件

- ConoHa VPSのDocker Engine / Docker Compose、SSH、ファイアウォールとHTTPS対応リバースプロキシが設定済み
- ドメインのDNSがVPSを指し、公開入口のTLS証明書が有効
- `production.env.example`を参考に、VPSのリポジトリ直下の `.env` に本物の値を設定し、`chmod 600 .env` を実行
- `FUJITNOTES_PROD_DB_PASSWORD` に十分強いランダム値
- `FUJITNOTES_ADMIN_USERNAME` と `FUJITNOTES_ADMIN_PASSWORD_HASH` に設定済み管理者情報。ハッシュはASP.NET Core Identity `PasswordHasher<string>` で生成し、平文パスワードは書かない
- 現行のDBを利用する場合は **事前に復元可能なバックアップ** を取得
- ASP.NET Core EF Core migrationの実行方法を確認（Compose起動だけで自動適用されるとは限らない）
- 必ず本番の `https://` をブラウザから使い、HTTP接続を許可しない（本番認証CookieはSecure）

## 2. Compose構成

`compose.prod.yaml`:
- Webは `127.0.0.1:3001` にだけ公開。HTTPSリバースプロキシから転送し、ポート3001を直接インターネットへ公開しない
- DBは外部ポート非公開、`prod-postgres-data` に永続化
- APIは外部ポート非公開
- 記事画像は `article-media-data`（API内 `/app/media`）
- 管理者CookieのData Protection鍵は `admin-dataprotection-keys`（API内 `/app/keys`）
- 管理者ユーザー名、ハッシュ、DBパスワードは `.env` から渡す。値がない場合、`docker compose config` が失敗する

```bash
cd /path/to/fujit-notes
cp production.env.example .env
chmod 600 .env
# エディタで .env のプレースホルダーを本物の安全な値に置き換えて保存
docker compose --env-file .env -f compose.prod.yaml config --quiet
```

`docker compose config` は設定を検証しますが、**引数なしのconfigは秘密値を表示する可能性があるため実行ログの共有時に注意**してください。

## 3. 起動と事後確認

マイグレーションとバックアップを確認後、作業手順の範囲で実施します。

```bash
docker compose --env-file .env -f compose.prod.yaml build
docker compose --env-file .env -f compose.prod.yaml up -d
docker compose --env-file .env -f compose.prod.yaml ps
docker compose --env-file .env -f compose.prod.yaml logs --tail=100 api web
curl -I http://127.0.0.1:3001/
```

**`up -d` の実行前にスキーマのEF Coreマイグレーションを適用する運用を確認してください。** 更新時も同様です。ログや状態に問題があれば公開入口を切り替える前に調査します。

確認するURL（HTTPSの正式ドメインで実施）: `/`, `/articles`, `/admin/login`, `/admin`, `/admin/articles/new`。管理者ログイン・下書き保存・画像表示・非公開記事の非表示を確認してください。

## 4. バックアップに必ず含めるもの

1. PostgreSQLのデータ：`pg_dump` による整合性あるダンプ（**DBの稼働中にボリュームを単純コピーしない**）
2. `article-media-data`：アップロードされた画像
3. `admin-dataprotection-keys`：Cookie認証鍵（**機密情報**。紛失すると既存のログインセッションが無効になる）

例（VPS Linux上でDockerを操作できる管理者が実行）：

```bash
mkdir -p backups
chmod 700 backups
docker compose --env-file .env -f compose.prod.yaml exec -T db \
  pg_dump -U fujitnotes -d fujitnotes -Fc > "backups/postgres-$(date +%Y%m%d-%H%M%S).dump"
docker run --rm \
  -v fujit-notes-prod_article-media-data:/data:ro \
  -v "$PWD/backups:/backup" \
  alpine:3.21 sh -c 'tar czf /backup/article-media.tar.gz -C /data .'
docker run --rm \
  -v fujit-notes-prod_admin-dataprotection-keys:/data:ro \
  -v "$PWD/backups:/backup" \
  alpine:3.21 sh -c 'tar czf /backup/admin-keys.tar.gz -C /data .'
chmod 600 backups/*
```

画像・鍵のアーカイブは毎回同じファイル名を使う例です。自動運用では日時を付けるなど世代管理を実装してください。既存の日次03:00のDBバックアップが継続しているかを確認し、**画像と認証鍵も別途バックアップ**してください。復元テストを実施するまでバックアップ完了とみなさないでください。外部ストレージの自動バックアップは別の計画です。

## 5. 未完了の本番環境作業

- VPSの実際の構成・容量・HTTPS・Firewall・DNSの確認
- 管理者ハッシュとDB認証情報の安全な配置
- EF Coreマイグレーションの本番実行・整合性確認
- 既存のバックアップの検証と画像ボリューム／Cookie鍵バックアップ
- Dockerのイメージと依存ライブラリの定期更新
- 外部からのHTTPSによる操作確認（実行者の判断が必要）

**このPRはVPSでのコマンド実行・本番データ更新を行いません。**
