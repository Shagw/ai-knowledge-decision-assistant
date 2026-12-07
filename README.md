# AI Knowledge & Decision Assistant

This is a multi-tenant SaaS MVP. Each organization uploads PDFs and gets a private, embeddable assistant that answers visitors' questions from those documents and cites its sources.

The assistant does more than retrieval plus chat. **An LLM handles language** (understanding the question, writing the answer). **System 1 decision models handle structured decisions** (classification, answerability, Boolean, Choice and Score). **Application logic** routes the question, runs independent decisions in parallel and combines their results.

```
Visitor question ─► token → organization ─► classify (System 1) ─► retrieve (org-scoped BM25)
   ─► answerability gate (System 1) ─► LLM: understand & decompose → typed decision specs
   ─► Boolean / Choice / Score decisions (System 1, in parallel) ─► combine (app logic, 3-valued)
   ─► LLM: write the answer from results + context ─► citation check ─► answer + references
```

---

## 1. Setup

> **Quick start:** `./setup.sh && npm start`. See **[SETUP.md](SETUP.md)** for the full step-by-step guide, a walkthrough of the app, questions to try, and troubleshooting.

**Prerequisites:** Node.js **22.13+** (built and tested on Node 24). The app uses the built-in `node:sqlite`, so there is nothing native to compile. You also need a **Groq API key** from https://console.groq.com/keys.

```bash
npm install
cp .env.example .env          # then set GROQ_API_KEY=gsk_...
npm run sample:pdfs           # (optional) regenerate the sample PDFs in sample-data/pdfs
npm run seed                  # create 2 demo organizations and ingest their PDFs
npm start                     # http://localhost:3000
npm run demo:site             # (2nd terminal) external website on http://localhost:5500
npm test                      # 37 automated tests (offline; uses a mock LLM)
npm run eval:questions        # run the 16 sample questions against the running server (uses Groq)
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `GROQ_API_KEY` | — | **Required** for real answers |
| `GROQ_UNDERSTANDING_MODEL` | `openai/gpt-oss-120b` | LLM #1: question understanding and decomposition (JSON mode) |
| `GROQ_ANSWER_MODEL` | `qwen/qwen3.8-27b` | LLM #2: answer generation. Using a different model also gives it a separate rate-limit bucket on Groq's free tier |
| `LLM_MAX_RETRY_WAIT_MS` | `20000` | The longest wait honoured when Groq asks the client to retry after a rate limit |
| `LLM_PROVIDER` | `groq` | `mock` = deterministic offline stub (used by tests) |
| `PORT` / `PUBLIC_BASE_URL` | `3000` / `http://localhost:3000` | Used to build assistant URLs and embed code |
| `DATA_DIR` | `./data` | SQLite database and private uploads (git-ignored) |
| `SESSION_TTL_HOURS` | `24` | Admin session lifetime |

### Demo accounts (created by `npm run seed`)

| Organization | Login | Knowledge base |
|---|---|---|
| Northbridge University | `admin@northbridge.example` / `northbridge123` | Scholarship_Rules.pdf, Student_Handbook.pdf, Hostel_Policy.pdf |
| Acme Logistics | `hr@acme.example` / `acmelogistics123` | Leave_Policy.pdf, Remote_Work_Policy.pdf, Travel_Expense_Policy.pdf |

The seed script prints each organization's assistant URL. You can also log in and copy it from the dashboard.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Browser
    D[Dashboard<br/>/dashboard] -->|session cookie| ADM
    W[External site<br/>embed.js / iframe] --> C[Chat page<br/>/a/:token]
    C -->|X-Assistant-Token| ASK
  end
  subgraph Server[Node.js / Express]
    ADM[/api/admin/*<br/>auth required/]
    ASK[/POST /api/ask<br/>token → org/]
    ADM --> ING[Ingestion<br/>validate → extract → chunk]
    ING --> DB[(SQLite<br/>orgs · docs · chunks · questions)]
    ASK --> P[Pipeline orchestrator<br/>application logic]
    P --> S1C[System 1: question classifier<br/>Naive Bayes]
    P --> R[Retriever<br/>per-org BM25 index]
    R --> DB
    P --> S1A[System 1: answerability<br/>logistic score]
    P --> L1[LLM #1 Groq<br/>understand / decompose]
    P --> E[Decision engine<br/>parallel fan-out]
    E --> B[Boolean model]
    E --> CH[Choice model]
    E --> SC[Score model]
    P --> CMB[Combiner<br/>Kleene logic]
    P --> L2[LLM #2 Groq<br/>answer generation]
  end
  ING --> FS[(Private file store<br/>data/uploads/orgId/)]
```

### Components

| Path | Responsibility |
|---|---|
| `src/app.js`, `src/server.js` | Express app, security headers, routing, static UI |
| `src/auth.js` | bcrypt passwords, hashed session tokens, assistant-token generation and validation |
| `src/routes/admin.js` | Authenticated organization APIs: account, documents, assistant, usage |
| `src/routes/public.js` | Visitor API: `POST /api/ask` and `GET /api/assistant-info`, authorized by token, CORS-open, rate-limited |
| `src/documents.js` | Upload limits, replace and delete, transactional ingestion |
| `src/ingestion/pdf.js` | Magic-byte check, page and size limits, per-page text extraction (`unpdf`/pdf.js) |
| `src/ingestion/chunker.js` | Page-aware, heading-aware chunking with sentence overlap |
| `src/retrieval/*` | Tokenizer and stemmer, per-organization BM25 index with document diversity |
| `src/system1/classifier.js` | **Classification** model: question type (Naive Bayes) |
| `src/system1/models.js` | **Boolean**, **Choice** and **Score** decision models, plus the **answerability** score model |
| `src/system1/conditions.js` | Typed, three-valued condition evaluator (true / false / unknown) |
| `src/system1/engine.js` | Runs independent decisions concurrently and isolates failures |
| `src/pipeline/askPipeline.js` | Orchestrator: the 10-step pipeline below, trace and usage logging |
| `src/pipeline/combiner.js` | Application logic that combines decision results into an overall verdict |
| `src/llm/*` | Groq client, prompts, Zod output schemas, mock provider |
| `public/` | Login/register, dashboard, chat page, `embed.js` widget |
| `examples/external-site/` | Third-party demo page that embeds the assistant from another origin |

### Request flow: `POST /api/ask`

| # | Step | Kind | Output |
|---|---|---|---|
| 1 | Validate token and question | app | org `{id, name}` or 401; question or 400 |
| 2 | **Classify** the question type | System 1 | `direct_info / policy / procedural / decision / comparison` + probability distribution |
| 3 | **Retrieve** from this org's index only | retrieval | top-k chunks with `filename`, `page`, `heading`, score, coverage |
| 4 | **Answerability** gate | System 1 | `p(answerable)`. If too low, the assistant replies "not in knowledge base" **without calling an LLM** |
| 5 | **Understand / decompose** | LLM #1 | JSON: user facts, decision specs (conditions extracted from the cited rules), combine plan |
| 6 | **Route**: validate specs with Zod; are decisions required? | app | valid decisions; malformed ones are rejected and logged |
| 7 | **Execute decisions** concurrently | System 1 | each decision returns a value (true/false/unknown, option, score) and a per-condition trace |
| 8 | **Combine** | app | overall verdict `yes / no / insufficient_information`, blocking decisions, missing facts |
| 9 | **Generate answer** from context and *authoritative* results | LLM #2 | text with `[S#]` citations, or `NO_ANSWER` |
| 10 | **Ground**: strip citations that don't exist, map refs to `file — page`, log usage | app | final response |

The response includes `answer`, `outcome`, `references[]`, `decision` (verdict, per-decision values, per-condition reasons) and `trace[]`. The trace records each step's kind, model, timing and output. It describes the data flow, not private chain-of-thought.

---

## 3. Knowledge base

* **Validation** (`src/ingestion/pdf.js`): the `%PDF-` magic bytes must be present (extension and MIME type aren't trusted). Size must be ≤ 10 MB (also enforced by multer while streaming). Page count must be ≤ 20. Encrypted, corrupted and image-only (no text) PDFs are rejected. There is a limit of **10 documents per organization**, duplicate filenames are rejected, and *replace* keeps the slot. Each error carries a code and a human-readable message.
* **Extraction**: text is extracted **per page** with pdf.js (via `unpdf`), so every chunk knows its page.
* **Chunking** (`src/ingestion/chunker.js`): hard line wraps are rebuilt into paragraphs. Section headings are detected (numbered or Title Case), and a new chunk starts at each heading. Long sections are split at about 160 words with about 40 words of sentence overlap. Chunks never cross a page boundary, which keeps citations exact. The heading is stored with the chunk and shown in the LLM context.
* **Indexing and retrieval** (`src/retrieval/retriever.js`): BM25 (k1 = 1.4, b = 0.75) over chunk text, heading and filename, using a light stemmer and stop-word list. The index is built **per organization** and cached in memory, keyed by organization id, and invalidated on upload, replace or delete. A diversity pass guarantees each strongly matching document contributes its best chunk, which matters for comparison questions. Each hit records **coverage**, the IDF-weighted share of the query's terms present in the chunk, which feeds the answerability model.
* **References**: each retrieved chunk gets a ref (`S1`…). The LLM cites refs inline, and the server checks every cited ref against what was actually retrieved, removing any invented ones. It then turns them into `Scholarship_Rules.pdf — Page 2` with a snippet.

*Why BM25 and not embeddings?* Groq doesn't offer an embeddings endpoint. Policy documents are full of exact terms (GPA, "sabbatical", "per diem"), where lexical search is strong and fully explainable. The retriever is a single function, so adding a vector score for hybrid search is a contained change (see §8).

---

## 4. AI architecture: LLM vs System 1 vs application logic

The design principle: **use the LLM where language is the problem; use small deterministic models where a decision is the problem.**

| Job | Component | Why this choice |
|---|---|---|
| What type of question is this? | **System 1 classifier** (multinomial Naive Bayes, engineered features such as first-person + numbers, comparison words, how-to patterns) | Runs in under 1 ms at no cost and is deterministic. Its output routes the request (retrieval depth) and is passed to the LLM as a hint |
| Is there anything in the KB to answer with? | **System 1 answerability score** (logistic over BM25 score, coverage and matched terms) | Stops off-topic questions before an LLM call, so there is no cost and no chance of a made-up answer. The LLM's `answerable_from_context` flag is a second check |
| What did the user tell us, and what rules apply? | **LLM #1** (Groq, JSON mode, Zod-validated) | Converting free text and policy prose into typed facts and conditions is a language-understanding task |
| Is each condition met? Which tier applies? How strongly are criteria met? | **System 1 Boolean / Choice / Score models** | Comparisons such as `3.6 ≥ 3.8` must be exact and repeatable. LLMs are unreliable at arithmetic and multi-clause logic, while a rule evaluator is auditable and never "changes its mind" |
| Combine into an overall answer | **Application logic** (Kleene three-valued AND/OR) | One failed requirement gives "no". A missing fact gives "need more info" rather than a guess |
| Explain the result to a human | **LLM #2** | Writing is a language task. The LLM receives results marked *authoritative* and is told not to re-decide them |

### Decision types demonstrated

* **Classification**: question type, from the Naive Bayes model.
* **Score**: answerability probability, from the logistic model. Policy *Score* decisions give a weighted share of criteria met plus an optimistic upper bound when facts are missing.
* **Boolean**: "Meets the GPA requirement?" Every Boolean decision is three-valued: `true / false / unknown`.
* **Choice**: "Which tier or category applies?" The model picks the most specific option whose conditions are fully met, or reports `unknown` together with the candidate options.

### Decomposition example

> *"I'm a third-year full-time student with a GPA of 3.6, no disciplinary record, and I already hold a sports scholarship. Am I eligible for the merit scholarship?"*

1. **Classifier** returns `decision` (p ≈ 1.0). **Retrieval** returns Scholarship_Rules p1 (§2 Merit), p2 (§2.1 tiers, §4 combining), and so on.
2. **LLM #1** extracts the facts `{year_of_study: 3, gpa: 3.6, enrollment_status: "full-time", has_disciplinary_action: false, has_sports_scholarship: true}`, then builds *independent* decisions from the cited rules:
   * D1 Boolean: year_of_study ≥ 2 `[S1]`
   * D2 Boolean: gpa ≥ 3.5 `[S1]`
   * D3 Boolean: full-time AND no disciplinary action `[S1]`
   * D4 Boolean: `ANY(has_sports_scholarship is false, gpa ≥ 3.8)` `[S2 §4]`
   * D5 Choice: Merit Gold (gpa ≥ 3.8) vs Merit Silver (3.5 ≤ gpa < 3.8)
   * overall = ALL(D1..D4)
3. The **decision engine** runs D1–D5 concurrently with `Promise.allSettled`, so one failing model doesn't affect the others. Results: D1 ✓, D2 ✓, D3 ✓, **D4 ✗** (3.6 < 3.8 while holding a sports scholarship), D5 = Merit Silver.
4. The **combiner** gives ALL(✓, ✓, ✓, ✗) = **no**, with D4 as the blocking decision.
5. **LLM #2** writes: *not eligible, because of the rule on combining scholarships*. It explains which conditions passed, notes that a 3.8 GPA would change the outcome, and cites Scholarship_Rules.pdf — Page 1 and Page 2.

If the user had left out their year of study, D1 would be `unknown`, the verdict would be `insufficient_information` and the assistant would ask for the missing detail. These questions are counted as **needs review** on the dashboard.

### Failure handling across the pipeline

| Failure | Behaviour |
|---|---|
| LLM #1 fails (timeout, rate limit, auth, invalid JSON) | `outcome: error`, a user-safe message, and the most relevant passages with page references |
| LLM returns a malformed decision spec | That spec is rejected by Zod and listed in the trace; the valid ones still run |
| A decision model throws or times out | Isolated: that decision becomes `unknown` with `status: error`, the verdict becomes `insufficient_information` and the question is marked *needs review* |
| LLM #2 fails after decisions succeeded | A **templated answer built from the System 1 verdict** is returned with a warning, so the decision still reaches the user |
| Nothing relevant found | Answerability gate or the LLM flag gives the "not in knowledge base" message, with no invented answer |

---

## 5. Security and tenant isolation

* **Two separate credentials.** Admin access uses an httpOnly, SameSite=Lax session cookie. Only the SHA-256 of the session token is stored, and passwords are bcrypt-hashed. Visitor access uses the **assistant token** (`ast_` + 256 random bits), which contains no information about the organization, its credentials or its documents. `/api/admin/*` only accepts the session cookie, so **an assistant token cannot reach the dashboard or admin APIs** (tested).
* **Server-side token validation**: format check, then database lookup to resolve the organization. Regenerating the token revokes the old one immediately, including every existing embed.
* **Isolation by construction.** Every tenant table has `organization_id`, and every query filters on it, including deletes and updates (`WHERE id = ? AND organization_id = ?`). The BM25 index is built from `WHERE organization_id = ?` and cached *per organization*, so a request can't reach another organization's chunks even if a later step goes wrong. Another organization's document id simply returns 404.
* **Private documents**: PDFs are stored under `data/uploads/<orgId>/` outside the static web root, and no route serves them. Visitors only see short snippets of chunks retrieved for their own question.
* **Public endpoint hygiene**: CORS is open only on `/api/ask` and `/api/assistant-info` (no cookies are involved). There is a JSON body limit and an in-memory rate limit per token and IP. The dashboard is sent with `X-Frame-Options: DENY`, while the chat page allows framing (`frame-ancestors *`) so it can be embedded.
* **Prompt-injection containment**: document text only reaches the LLM as quoted context. Model output is schema-validated before use, decisions are computed outside the LLM, and citations are checked against what was retrieved.

**Isolation tests** (`test/isolation.test.js`) cover:
* two organizations, each listing only its own documents;
* each assistant answering only from its own PDFs;
* cross-organization questions returning `no_answer`;
* the retriever for organization B never returning organization A's chunks, even for an exact-text query;
* assistant tokens rejected on every admin route;
* cross-organization delete, replace and trace attempts returning 404;
* per-organization usage counts;
* uploads not reachable over HTTP;
* token rotation revoking the old token;
* logout invalidating the session.

---

## 6. API

All responses are JSON. Errors have the form `{ "error": { "code": "...", "message": "user-facing text" } }`.

**Admin**: needs a session cookie, except register and login.

| Method | Path | Description |
|---|---|---|
| POST | `/api/admin/auth/register` | `{organizationName, email, password}` creates an organization and logs in |
| POST | `/api/admin/auth/login` | `{email, password}` |
| POST | `/api/admin/auth/logout` | |
| GET | `/api/admin/me` | Current organization |
| GET | `/api/admin/documents` | Documents with pages, size, chunks and status, plus limits and usage |
| POST | `/api/admin/documents` | multipart `files[]`. Per-file results (`201` all ok, `207` partial, `409`/`422` none ok) |
| PUT | `/api/admin/documents/:id` | multipart `file`: replace a document |
| DELETE | `/api/admin/documents/:id` | |
| GET | `/api/admin/assistant` | Assistant URL, token, rotation time, embed snippets |
| POST | `/api/admin/assistant/regenerate` | Rotates the token and revokes the old one |
| GET | `/api/admin/usage` | Totals: asked / answered / not-in-KB / needs-review / errors. By type, plus recent questions |
| GET | `/api/admin/usage/:id/trace` | Pipeline trace for one question |

**Public**: needs an assistant token in the `X-Assistant-Token` header (or `token` in the body).

| Method | Path | Description |
|---|---|---|
| POST | `/api/ask` | `{question}` returns `{answer, outcome, references[], decision, questionType, latencyMs, trace[]}` |
| GET | `/api/assistant-info` | `{organizationName}` for the chat header |
| GET | `/a/:token` | Chat page (404 page if the token is invalid) |
| GET | `/embed.js` | Floating-widget embed script |

Error codes include `INVALID_PDF`, `ENCRYPTED_PDF`, `NO_TEXT`, `TOO_MANY_PAGES`, `FILE_TOO_LARGE`, `DOCUMENT_LIMIT_REACHED`, `DUPLICATE_FILENAME`, `PDF_PROCESSING_FAILED`, `INVALID_ASSISTANT_TOKEN`, `EMPTY_QUESTION`, `QUESTION_TOO_LONG`, `RATE_LIMITED`, `LLM_UNAVAILABLE`, `LLM_RATE_LIMITED`, `LLM_AUTH_FAILED`, `LLM_NOT_CONFIGURED` and `LLM_BAD_OUTPUT`.

### Embedding

```html
<!-- floating chat button -->
<script src="http://localhost:3000/embed.js" data-assistant-token="ast_..." async></script>
<!-- or inline -->
<iframe src="http://localhost:3000/a/ast_...?embed=1" style="width:100%;max-width:420px;height:600px;border:0"></iframe>
```

`npm run demo:site` serves `examples/external-site/` on **another origin** (port 5500) with both embed styles. The dashboard's *Preview on the demo external website* link opens it with the current token.

---

## 7. Test data and tests

* `sample-data/pdfs/`: two organizations with three PDFs each, all fictional. `sample-data/generate-pdfs.js` regenerates them.
* `sample-data/test-questions.json`: **16 questions**, each with expected outcome, verdict, required mentions and expected sources:
  * direct info, policy, procedural and comparison questions;
  * **6 multi-condition decision questions**, including several that need multiple structured decisions (Q4, Q5: Boolean plus Choice);
  * one that requires asking the user for more information;
  * 2 questions with no answer in the knowledge base;
  * 2 **cross-tenant** questions.
* `npm run eval:questions [Q4]` runs the questions against the live server and prints the outcome, verdict, each decision, the answer and its sources.
* `npm test` runs **37 offline tests** with no network access, using a mock or scripted LLM:
  * `isolation.test.js`: multi-tenant security, as listed in §5;
  * `limits.test.js`: every upload limit and validation error, replace and delete, and question validation;
  * `pipeline.test.js`: the multi-decision flow with a scripted LLM (System 1 decides and the LLM only phrases); missing information; LLM failure at each stage; the answerability gate stopping LLM calls; removal of invented citations;
  * `system1.test.js`: operators, three-valued logic, the Boolean, Choice and Score models, parallel execution and failure isolation, combination, and classifier accuracy on the sample questions.

---

## 8. Known limitations and production improvements

| Limitation in this MVP | Production improvement |
|---|---|
| Lexical retrieval (BM25) only | Hybrid search: add embeddings (pgvector, Qdrant) plus a reranker, combined with reciprocal rank fusion |
| Rules are extracted from retrieved text for each question | Extract rules once at ingestion into a versioned per-organization rule base that an admin reviews and approves. Ask-time LLM work is then only fact extraction |
| Classifier and answerability weights are seeded by hand | Train on labelled production logs; calibrate thresholds per organization; track drift |
| Decision models run in-process (concurrency comes from `Promise.allSettled`) | The engine already depends only on an async `run(decision, facts)` contract, so a hosted System 1 service (e.g. Laya) or worker threads can be plugged in for real parallel CPU work |
| Ingestion is synchronous in the request | Background job queue with progress states (the `status` column already exists), OCR for scanned PDFs |
| SQLite, local disk, in-memory index cache and rate limiter | Postgres with row-level security on `organization_id`, object storage with per-tenant encryption, Redis for the cache and rate limiting, horizontal scaling |
| Simple email/password authentication | SSO/OIDC, multiple users per organization with roles, email verification, password reset, CSRF tokens, audit log |
| Token in the URL | Allow-listed embed origins per organization, short-lived signed visitor sessions, token scopes |
| No conversation memory | Multi-turn context, so follow-up answers can fill in `missingFacts` |
| English-only tokenizer | Multilingual tokenization and embeddings |

---

## 9. Demo video outline (8–15 min)

1. **(1 min)** The problem and the principle: an LLM for language, System 1 for decisions, application logic to coordinate them.
2. **(2 min)** Register a new organization, upload PDFs, show a limit error (for example a 21-page PDF), delete and replace a document.
3. **(1 min)** Assistant URL, copy embed code, regenerate the token (the old link stops working).
4. **(1 min)** `npm run demo:site`: the assistant embedded on a different origin.
5. **(3 min)** Questions: direct, procedural, comparison, not-in-KB. Show the sources panel.
6. **(3 min)** The **decision flow** with Q4: decomposition into D1–D5, the parallel System 1 trace, the per-condition reasons and the combined verdict. Then Q6, where missing information leads the assistant to ask for details.
7. **(2 min)** **Isolation**: ask Acme's assistant a Northbridge question and get no answer. Run `npm test`.
8. **(1 min)** Architecture diagram walkthrough and limitations.
