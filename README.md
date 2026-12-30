# 放置めくり

**放置少女 × 小倉百人一首 坊主めくり**のブラウザゲームです。  
GitHub Pages（オフライン版）と **Cloudflare Workers + Durable Objects（オンライン対戦版）** の両方に対応しており、右上ボタンから相互に行き来できます。

- **オフライン版（GitHub Pages）**: https://t-matsumon.github.io/hcsj_nenga/
- **オンライン版（Cloudflare Workers）**: https://houchi-mekuri.matsumon.workers.dev/?mode=online
- **コラボ除外の全786副将を収録**: [data/characters.json](data/characters.json) / `assets/characters/*.webp`（`128×128` WebP 最適化済み・計 3.42 MB）
- **小倉百人一首 全100首（パブリックドメイン）**: [data/hyakunin_isshu.json](data/hyakunin_isshu.json) ＋独自SVG絵札
- **8種スタンプ（左右吹き出し演出）**: `よろしく！` / `ナイス！` / `ありがと！` / `やばい…` / `姫こい！！` / `いただき♪` / `圧勝〜♪` / `どんまい`
- **8色プレイヤーカラー識別**: 緋・瑠璃・山吹・若竹・藤・桜・浅葱・柿で席・行動バナー・吹き出し・履歴・結果を一目で識別
- **2〜8人オンライン対戦**: 合言葉ルーム（6文字コード・招待URL）・定員変更・CPU副将補充・観戦・再接続・放置ルーム自動終了（全員退出2時間／無操作6時間）対応
- **短縮版モード（30枚 / 50枚 / 100枚）**: 姫・坊主・蝉丸の比率を保ったバランス編成でサクッと遊べます
- **𝕏 リザルト共有＆コピー**: 順位・ハイライト・ハッシュタグ（`#放置少女` `#放置めくり`）を文章でワンタップ共有（ルームコードは非公開）
- **スマホ最適化**: 片手操作しやすい 3カラム卓・横スクロール対戦相手バー・4×2 スタンプ配置

## Cloudflare Workers（オンライン版）の公開手順（無料プランOK）

リポジトリには [wrangler.jsonc](wrangler.jsonc)（`new_sqlite_classes` の Durable Objects 設定）と [.assetsignore](.assetsignore) が含まれているため、GitHub 連携だけで無料デプロイできます。

1. Cloudflare ダッシュボード → **Workers & Pages** → **Create**
2. **Import a repository** で `T-matsumon/hcsj_nenga` を選択し、ブランチを **`gh-pages`** に設定
3. ビルド設定は空のまま **Deploy** を実行（`wrangler.jsonc` と `worker/index.js` が自動認識されます）
4. 発行された `https://houchi-mekuri.<subdomain>.workers.dev` URL を、GitHub Pages 版右上の「オンライン版はこちら」ダイアログに入力・保存するとワンタップで移動できます（[js/config.js](js/config.js) の `DEFAULT_ONLINE_URL` に設定して固定することも可能です）。

## ローカル動作確認・テスト

```bash
# 単体テスト（エンジン・2〜8人ルーム・スタンプ・色重複防止・デッキ秘匿）
node --test tests/online_room.test.mjs

# ローカル開発サーバー（オフライン＋WebSocketオンライン両対応）
node scripts/local_online_server.mjs --port 8787

# 静的モード確認（GitHub Pages相当）
node scripts/local_online_server.mjs --port 8788 --static-only
```

## 著作権・データについて

- **小倉百人一首（和歌原文）**: 著作権保護期間満了のパブリックドメイン
- **札イラスト**: 独自のSVGベクター描画（[js/cardArt.js](js/cardArt.js)）
- **副将データ・アイコン**: 外部IP／実在タレントのコラボ47キャラ（15コラボ）を除外し、786キャラを収録しています。
