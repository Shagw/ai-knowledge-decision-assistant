# Setup Guide

This guide takes you from a fresh clone to a running assistant, with demo data, in about 5 minutes. For the architecture and design, see [README.md](README.md).

---

## Prerequisites

| Requirement | Version | Check |
|---|---|---|
| Node.js | **22.13 or newer** (tested on 24) | `node -v` |
| npm | comes with Node.js | `npm -v` |
| Groq API key | free | https://console.groq.com/keys |
| Git | any | `git --version` |

You don't need a database server, Docker or Python. The app uses Node's built-in SQLite (`node:sqlite`), so nothing native has to be compiled.

---

## Option A: one command (macOS / Linux)

```bash
git clone https://github.com/Shagw/ai-knowledge-decision-assistant.git
cd ai-knowledge-decision-assistant
./setup.sh
npm start
```

`setup.sh`:
1. checks your Node.js version;
2. installs dependencies;
3. creates `.env` and asks for your Groq key (the key is not shown as you type);
4. generates the sample PDFs and seeds the two demo organizations;
5. runs the offline test suite.

To run it without the key prompt: `GROQ_API_KEY=gsk_... ./setup.sh`

---

## Option B: step by step (any OS, including Windows)

### 1. Clone and install

```bash
git clone https://github.com/Shagw/ai-knowledge-decision-assistant.git
cd ai-knowledge-decision-assistant
npm install
```

### 2. Configure the environment

```bash
cp .env.example .env        # Windows (PowerShell): Copy-Item .env.example .env
```

Open `.env` and set your key:

```ini
GROQ_API_KEY=gsk_your_key_here
```

The other values have working defaults:

| Variable | Default | Notes |
|---|---|---|
| `GROQ_UNDERSTANDING_MODEL` | `openai/gpt-oss-120b` | Turns the question into facts and decision specs (JSON) |
| `GROQ_ANSWER_MODEL` | `qwen/qwen3.8-27b` | Writes the final answer; a different model means a separate free-tier rate-limit bucket |
| `PORT` | `3000` | |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | Used in assistant links and embed code. Change it if you deploy |
| `DATA_DIR` | `./data` | SQLite database and uploaded PDFs (git-ignored) |
| `LLM_PROVIDER` | `groq` | `mock` runs the app offline with a fake LLM (for tests only) |

> Groq retires models from time to time. If you see `model_not_found`, list the models available to your key and pick one:
> ```bash
> curl -s https://api.groq.com/openai/v1/models -H "Authorization: Bearer $GROQ_API_KEY" | grep '"id"'
> ```

### 3. Load the demo data

```bash
npm run sample:pdfs     # generates 6 sample PDFs in sample-data/pdfs (already committed; optional)
npm run seed            # creates 2 organizations and ingests their PDFs
```

The seed script prints each organization's login and assistant URL. It is safe to run again: it resets only the two demo organizations.

### 4. Run

```bash
npm start               # http://localhost:3000
```

Use `npm run dev` instead for auto-reload while editing.

---

## Using the app

### Demo accounts

| Organization | Email | Password | Documents |
|---|---|---|---|
| Northbridge University | `admin@northbridge.example` | `northbridge123` | Scholarship rules, student handbook, hostel policy |
| Acme Logistics | `hr@acme.example` | `acmelogistics123` | Leave, remote work, travel and expense policies |

You can also click **Create account** on the login page to register a new organization.

### Walkthrough

1. Go to **http://localhost:3000** and log in.
2. Under **Knowledge base**, upload, replace or delete PDFs (limit: 10 PDFs, 20 pages each, 10 MB each).
3. Under **Assistant**, copy the assistant URL, open it, or regenerate the token. Copy the embed code (script or iframe).
4. Open the assistant URL and ask a question. Answers show source pages and, for eligibility questions, each decision with ✓ / ✗ / ?.
5. Under **Usage**, see questions asked, answered, not in the knowledge base, and needing review. Click **Trace** to see the pipeline steps for a question.

### Embedding on an external website

In a second terminal:

```bash
npm run demo:site       # serves an unrelated "Campus News" site on http://localhost:5500
```

In the dashboard, click **Preview on the demo external website**. It opens the external site with your organization's token, showing both the floating chat button and the inline iframe.

To embed on your own page:

```html
<script src="http://localhost:3000/embed.js" data-assistant-token="ast_..." async></script>
```

### Questions to try

| Ask Northbridge's assistant | What it demonstrates |
|---|---|
| How much is the Sports Scholarship worth per year? | Direct information |
| How do I apply for a scholarship and what documents do I need? | Procedural |
| I'm a third-year full-time student with a GPA of 3.6, no disciplinary record, and I already hold a sports scholarship. Am I eligible for the merit scholarship? | Several decisions run in parallel; verdict: **No** |
| I'm in my second year, full-time, GPA 3.9, no disciplinary actions and no other scholarship. Am I eligible and which tier would I get? | Boolean and Choice decisions; result: **Yes, Merit Gold** |
| Can I get the merit scholarship? My GPA is 3.7. | Missing information, so the assistant asks for the rest |
| What is the parking fee for students on campus? | Not in the knowledge base |
| How many weeks of paid parental leave does a primary caregiver get? | **Isolation**: this is Acme's content, so Northbridge's assistant doesn't answer |

The full set of 16 questions with expected results is in `sample-data/test-questions.json`.

---

## Testing

```bash
npm test                        # 37 offline tests (no API key or network needed)
npm run eval:questions          # 16 sample questions against the running server (uses Groq)
npm run eval:questions Q4       # a single question
```

`eval:questions` waits 7 seconds between questions to stay within Groq's free-tier limit. Change the delay with `EVAL_DELAY_MS`.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `SyntaxError` or `node:sqlite` not found | Upgrade to Node.js 22.13+ |
| `ExperimentalWarning: SQLite is an experimental feature` | Harmless; the npm scripts already hide it |
| Answers say *"The AI service is not configured"* | Set `GROQ_API_KEY` in `.env` and restart `npm start` |
| *"The AI service rejected our credentials"* | The key is wrong or revoked; create a new one at console.groq.com |
| *"The AI service is busy right now"* | Groq free-tier rate limit (about 8k tokens per minute per model). Wait a few seconds and ask again |
| `model_not_found` in the server log | The model was retired; see the note in step 2 |
| `EADDRINUSE: address already in use :3000` | Another process is using the port. Stop it, or run `PORT=3001 PUBLIC_BASE_URL=http://localhost:3001 npm start` |
| `Login failed ... Did you run "npm run seed"?` | Run `npm run seed` |
| PDF upload says *"contains no extractable text"* | The PDF is a scanned image; OCR isn't supported in this MVP |
| Start over with a clean slate | Stop the server, delete the `data/` folder, then run `npm run seed` again |
