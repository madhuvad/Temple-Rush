# Temple Rush

**Temple Rush** is a simple, mobile-friendly public web dashboard that helps pilgrims plan visits to six major Indian temples:

1. **Tirumala (Tirupati)** — Andhra Pradesh
2. **Sabarimala** — Kerala
3. **Vaishno Devi** — Jammu & Kashmir
4. **Kashi Vishwanath** — Uttar Pradesh
5. **Shirdi Sai Baba** — Maharashtra
6. **Ram Mandir (Ayodhya)** — Uttar Pradesh

---

## How It Works (in Plain English)

1. **Fetch a Draft (AI + Google Search):** When you trigger a refresh, the server asks Google Gemini (with Google Search enabled) to look up the latest **official** pilgrim counts, wait times, caps, closures, and source links for all six temples.
   - If no official count from the last 3 days is found, it shows **"Not published"** instead of guessing.
   - Tomorrow's crowd range is always labeled **"estimate, not official"** and is based only on stored recent figures, the same weekday last week, published daily caps, and announced festivals.
   - The new report is saved safely to `data/draft.json` and archived to `data/history/YYYY-MM-DD.json`.
2. **Review & Approve:** You open the private Admin page, inspect every temple card, and click **Approve & Publish**. That copies `data/draft.json` to `data/latest.json`.
3. **Public Website:** Visitors at `/` only ever read `data/latest.json` — fast, reliable, and no AI calls happen when visitors open the page.

---

## Step-by-Step: Run on Your Computer

### Step 1: Check Node.js
Make sure Node.js (version 20 or 22 LTS) is installed. Open **PowerShell** and run:

```powershell
node -v
```

If you see a version number like `v22.x.x` or `v20.x.x`, you are ready. Otherwise, download Node.js 22 LTS from [https://nodejs.org/](https://nodejs.org/).

### Step 2: Open the Project Folder
In PowerShell, go to the `Temple Rush` folder:

```powershell
cd "C:\Users\Madhu.Vadlamani\Downloads\Temple Rush"
```

### Step 3: Install Packages (One Time)
```powershell
npm install
```

### Step 4: Set Your Secret Keys in `.env`
Open the `.env` file in Notepad (if it doesn't exist yet, copy `.env.example` and rename it to `.env`). Update these lines:

```env
GEMINI_API_KEY=paste_your_real_gemini_key_here
GEMINI_MODEL=gemini-2.5-flash
ADMIN_TOKEN=pick-your-own-secret-password
PORT=3000
```

- **How to get a Gemini API key:** Go to [Google AI Studio](https://aistudio.google.com/apikey), sign in with Google, click **Create API key**, and paste it next to `GEMINI_API_KEY=`.
- **Keep `.env` private:** `.env` is already listed in `.gitignore` so your key will never be uploaded to Git. The app never prints or logs your key.

### Step 5: Start the Website
```powershell
npm start
```

You will see:

```text
Temple Rush is running on http://localhost:3000
```

- **Public dashboard:** Open [http://localhost:3000](http://localhost:3000) in your browser.
- **Admin review page:** Open `http://localhost:3000/admin?token=YOUR_ADMIN_TOKEN` (using the local default `.env`, that is `http://localhost:3000/admin?token=temple-admin-local`).
- To stop the server, press `Ctrl + C` in the PowerShell window.

---

## Daily Update Workflow

### Option A — Easy Browser Way (Recommended)
1. Open your Admin URL: `http://localhost:3000/admin?token=YOUR_ADMIN_TOKEN`
2. Click **Refresh Draft with Gemini AI** and wait 10–25 seconds while Gemini checks official sources for all six temples.
3. Review the preview cards on the page (check counts, "Not published" items, predictions, tips, and source links).
4. Click **Approve & Publish** to push the draft live to the public page.

### Option B — Trigger Refresh via Command Line
If you ever want to automate the refresh (for example via a scheduled job), send a `POST` request to `/api/refresh` with your `ADMIN_TOKEN` in the `x-admin-token` header:

```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/refresh" -Headers @{ "x-admin-token" = "YOUR_ADMIN_TOKEN" }
```

Then open `/admin?token=YOUR_ADMIN_TOKEN` and click **Approve & Publish**.

---

## Deploy Unchanged to Azure App Service

No code changes are needed to run on Azure App Service:

1. In the **Azure Portal** ([portal.azure.com](https://portal.azure.com)), create a **Web App**:
   - **Publish:** Code
   - **Runtime stack:** **Node 22 LTS**
   - **Operating System:** Linux (Free `F1` tier works to start)
2. Go to **Settings → Environment variables** (App settings) and add:
   - `GEMINI_API_KEY` = your real Gemini API key
   - `GEMINI_MODEL` = `gemini-3.5-flash-lite`
   - `ADMIN_TOKEN` = a strong secret passphrase
   - *(Do **not** manually set `PORT` — Azure sets `PORT` automatically and `server.js` reads it.)*
3. Click the **`>_` Cloud Shell** icon at the top of Azure Portal → **Upload** `temple-rush.zip` → run:
   ```bash
   az webapp deploy --resource-group YOUR_RESOURCE_GROUP --name YOUR_APP_NAME --src-path temple-rush.zip --type zip
   ```
4. Visit `https://<your-app-name>.azurewebsites.net/` for the public dashboard and `https://<your-app-name>.azurewebsites.net/admin?token=YOUR_ADMIN_TOKEN` for admin approval.

---

## Deploy Unchanged to Google Cloud Platform (Cloud Run)

1. Open [console.cloud.google.com](https://console.cloud.google.com) and click **`>_` Activate Cloud Shell** (top right) → click **⋮ → Upload** → upload `temple-rush.zip`.
2. Run in Cloud Shell (replace `YOUR_KEY` and `YOUR_SECRET`):
   ```bash
   unzip -o temple-rush.zip -d temple-rush && cd temple-rush
   gcloud run deploy temple-rush --source . --region asia-south1 --allow-unauthenticated --set-env-vars GEMINI_API_KEY=YOUR_KEY,GEMINI_MODEL=gemini-3.5-flash-lite,ADMIN_TOKEN=YOUR_SECRET
   ```
3. Google Cloud prints your live public `https://temple-rush-xxxx.a.run.app` link right away.

---

## Project Files at a Glance

| File / Folder | Purpose |
| --- | --- |
| `server.js` | Entire backend: Express server, Gemini Search refresh, Admin approval, file storage |
| `public/index.html` | Public "Temple Rush Today" web page |
| `public/styles.css` | Black and gold mobile-friendly styling |
| `public/app.js` | Loads `/api/latest` and formats Indian numbers (`1,50,000`) |
| `data/latest.json` | Currently published data displayed to the public |
| `data/draft.json` | Latest AI draft waiting for approval |
| `data/history/YYYY-MM-DD.json` | Daily archive used for same-weekday predictions |
| `.env` | Your private local keys (never committed to Git) |
