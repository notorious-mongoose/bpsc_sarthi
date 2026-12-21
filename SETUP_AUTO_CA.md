# Auto-Updating Bihar Current Affairs (Zero Database)

## 4-Step Setup (Free Forever)

1. **Create a GitHub repository** (public or private) and upload all files from this folder (including the hidden `.github/workflows/update-current-affairs.yml` file).
2. **Connect to Netlify**: In Netlify, click **Add new site → Import an existing project**, pick your GitHub repo, and click **Deploy site** (no build command needed; `netlify.toml` handles everything).
3. **Run it once manually to verify**: In your GitHub repo, go to **Actions → Update Bihar Current Affairs → Run workflow**. Within ~15 seconds it will populate `data/current_affairs.json` with fresh Bihar, Schemes, and National news, and Netlify will automatically redeploy.
4. **Automatic Daily / Weekly / Monthly Archive**: From then on, GitHub Actions runs every morning at **6:00 AM IST**, appends new Bihar updates, keeps a rolling 12-month archive, and your website automatically organizes them under the **Daily**, **Weekly**, and **Monthly** tabs.
