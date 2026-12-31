# Web deployment

School MIS Pro web previews and deployments are managed by the Cloudflare Pages Git integration for the `schoolmis-pro` Pages project.

- Static site output: `www/`
- Cloudflare Pages posts preview URLs on pull requests when a preview deployment completes.
- Keep `v2-19-development` as a development/preview branch; the production branch is configured separately in Cloudflare Pages settings.
- Do not add a second Netlify or token-based Wrangler deployment workflow. The repository does not have the required Netlify credentials, and Cloudflare's Git integration already provides successful pull-request previews.
- For deployment failures, inspect the Cloudflare Pages deployment associated with the branch or pull request. A successful GitHub CI run alone is not proof of a completed Pages deployment.
