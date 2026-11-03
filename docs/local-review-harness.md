# The local review harness

An **isolated** compatibility harness for the local approval application
contract. It drives a real browser against a real local application, a real
PostgREST and a real disposable database.

It is a HARNESS, not a second panel. It lives inside the existing review
panel repository, it reuses that panel's own `ReviewPage` and
`QuestionEditor`, and it is not reachable from the production entry point.

---

## The two local pages

| Page | What it is |
|---|---|
| `/local-review.html` | **The panel's own `ReviewPage`**, mounted with the local contract transport. This is the point of the harness: the production page, exercised against the local contract. |
| `/local-review-contract.html` | The contract screen: one question, one action at a time, with the versions, the diagnostics and the retry state in sight. |

Neither page is in the production build: they have their own Vite config
(`vite.local-review.config.ts`), their own build output (`dist-local-review/`)
and their own HTML entry points.

---

## What was extracted, and where it lives

The contract rules are SHARED code. They live in `src/review/` and are used by
both the production page and the local harness:

| Module | What it holds |
|---|---|
| `src/review/contractTypes.ts` | the DTOs: the snapshot, the action request, the action response, the structured refusal |
| `src/review/digest.ts` + `sha256.ts` | the canonical option-list digest (proven against frozen Python/SQL vectors) |
| `src/review/intent.ts` | the PATCH intent (untouched / cleared / a value) and the bound answer selection |
| `src/review/mapping.ts` | the content view: the snapshot to the editor's question |
| `src/review/submission.ts` | the frozen submission and how a failure is classified (conflict / refused / unknown) |
| `src/review/transport.ts` | the transport the page talks to, and its capabilities |
| `src/review/useContractReview.ts` | the contract mode's state: the snapshot base, the versions, the races, the conflict |
| `src/review/ContractReviewPanel.tsx` | the snapshot's versions, its diagnostics and the actions |

The LOCAL code stays local: the auth, the destination guard, the client, the
fixtures, the transport and the entry points are in `src/local-review/`.

**The direction of the dependency is one way.** A production module never
imports `src/local-review/*`, and the shared contract code never imports it
either. `src/review/__tests__/isolation.test.ts` enforces both.

---

## What the panel does, and what it does not

The production `ReviewPage` behaves exactly as it always has. The contract
mode is selected by giving the page a transport, and **only** the local entry
point does that - there is no flag and no environment variable.

In contract mode:

- the editor's base is the **snapshot**, never a browse row;
- the editor is **not actionable** until the snapshot has arrived, and it
  stops being actionable when a snapshot fails or a conflict is raised;
- the versions that go into a request are the ones of the snapshot the draft
  belongs to;
- a submission is **frozen** when it is built, and a retry sends exactly that
  request;
- a conflict keeps the draft and rebases nothing - the way on is a deliberate
  reload;
- nothing is ever submitted automatically.

The capabilities that the contract cannot carry are **hidden**, not merely
ignored: bulk decisions, custom creation, duplicate, delete, group
assignment, triage mutations, packs/export/publishing, and the review notes.
A hidden control cannot reach the old writers at all.

---

## What it is, and what it is not

| | |
|---|---|
| It IS | separate pages with their own Vite config |
| It IS | a local-only API client with **no production fallback** |
| It IS | a real local reviewer session, obtained from the local auth service |
| It IS | the panel's own `ReviewPage` and `QuestionEditor` |
| It is NOT | a replacement for the production review page |
| It is NOT | in the production navigation |
| It is NOT | a second browse/review/navigation system |
| It does NOT | ever contact the production API or the production Supabase project |

The production build is untouched: `vite.config.ts` still builds `index.html`
only, and the harness builds into `dist-local-review/`.

---

## The path it exercises

```
panel local-review.html  (the harness)
        |  Authorization: Bearer <a token the LOCAL auth service issued>
        v
127.0.0.1:8001  the isolated local approval application
        |  PostgREST RPC, Content-Profile: approval
        v
supabase_db_supalocal  the disposable rehearsal database
```

---

## Prerequisites

* The disposable local Supabase stack is running (`supalocal` compose
  project): Postgres, PostgREST and GoTrue.
* The backend checkout has a virtual environment at `.venv`.
* Node 20+ and the panel's dependencies installed (`npm install`).

Point the harness at a different backend checkout with `PDFINGESTION_ROOT`.

---

## Running it

### The whole thing, end to end

```powershell
cd <panel>
npm install
npm run test:browser
```

`npm run test:browser` does all of this, and it **fails** if the local stack
is not available:

1. verifies the target really is the disposable local stack;
2. builds the rehearsal environment;
3. seeds the harness's own rows and creates REAL local auth users;
4. starts the local approval application on `127.0.0.1:8001`;
5. starts the harness's page on `127.0.0.1:5273`;
6. runs the browser acceptance tests in the system Edge;
7. tears everything down again.

Exit code `2` means the stack was not available. A **skipped** browser test
is treated as a failure, so an unavailable stack can never be reported as a
successful validation.

### By hand

```powershell
# 1. prepare the disposable stack and write the manifest
<PDFingestion>\.venv\Scripts\python.exe scripts\local_review_stack.py setup `
    --pdfingestion <PDFingestion> --out local-review-harness.json

# 2. start the local approval application
<PDFingestion>\.venv\Scripts\python.exe -m pdf_ingestion.tests.local_approval_app `
    --no-rebuild --host 127.0.0.1 --port 8001

# 3. start the harness's page (in another shell)
$env:VITE_LOCAL_REVIEW_API_BASE = 'http://127.0.0.1:8001'
$env:VITE_LOCAL_SUPABASE_URL = 'http://127.0.0.1:54321'
$env:VITE_LOCAL_SUPABASE_ANON_KEY = '<the anon key from the manifest>'
npm run local-review

# 4. open http://127.0.0.1:5273/local-review.html
```

`--no-rebuild` matters: a rebuild drops and recreates the approval schema, so
it would also remove the staff shadow the harness seeded and the harness's own
reviewer would no longer be allowed to act.

### The environment variables

| Variable | Meaning | Fallback |
|---|---|---|
| `VITE_LOCAL_REVIEW_API_BASE` | the local approval application | **none** |
| `VITE_LOCAL_SUPABASE_URL` | the local auth service | **none** |
| `VITE_LOCAL_SUPABASE_ANON_KEY` | the local anon key | **none** |

There is deliberately **no fallback**: without these the harness shows
"the local review backend is not reachable" and sends nothing anywhere.

---

## The accepted local destinations

"The harness does not fall back to the production API" is not enough on its
own: an explicit environment value could still point the harness at a hosted
service, and then a request - and the reviewer's token - would leave the
machine. So every destination is checked **before** anything is sent.

The rules live in `src/local-review/localGuard.ts` and are explicit:

| | Accepted |
|---|---|
| Hosts | `127.0.0.1`, `localhost`, `::1` |
| The local review application | port **8001** only |
| The local auth service | port **54321** only |

A destination is accepted only when it is an absolute `http:`/`https:` URL,
its host is one of the loopback names above, **and** its port is one of the
ports allowed for that destination. The port has to be explicit: a URL
without a port means port 80 or 443, and no local service here listens on
either.

Both clients are guarded:

* the **API client** checks the configured base before it is used, and checks
  every request URL;
* the **auth client** checks the configured auth URL *before the client is
  built*, so a hosted auth URL is refused **before an email and a password
  are submitted**, and every request the auth client makes is checked too;
* **no request follows a redirect** (`redirect: 'error'`), so a redirect can
  never carry the caller's token to another destination.

A refused destination is reported as a refusal, not as a network failure:
the harness says which destination it refused and why.

---

## What the harness does not offer

The local action contract has **no Review Notes field**. The harness therefore
**hides** the editor's Review Notes field rather than showing a reviewer
something that would never be persisted. The production review page keeps it.

The credentials the harness uses live in `local-review-harness.json`, which is
git-ignored and regenerated per run.

---

## The tests

```powershell
npm test              # the unit and component tests (vitest)
npm run typecheck     # the production sources
npm run typecheck:tests  # the browser tests
npm run test:browser  # the browser acceptance tests, end to end
```

The unit tests cover the canonical option-list digest (against frozen vectors
from the backend's own Python and SQL implementations), the PATCH builder's
three states, the selection rules, the frozen request, the local client's
isolation guarantees, the editor's backward-compatible extension, the
contract mode's state (the snapshot base, the versions, the loading races,
the conflict and the exact retry), the production mode's unchanged
behaviour, the local capability restrictions, and the isolation between the
production code and the harness.

There are two browser suites:

* **the contract screen** (`local-review.spec.ts`): an approved reviewer
  loading a row; an unapproved reviewer and an ordinary user being refused;
  an edit surviving a reload; the three PATCH states on the wire; a changed
  option list requiring a new bound selection; an invalid draft saving with
  diagnostics and not being approved; an unresolved row staying viewable and
  correctable; an unresolved row being rejectable with a reason; two
  reviewers conflicting with the second one's draft preserved; a lost
  response retried exactly with one history event; an unreachable backend
  being visible with nothing going to production; and the production entry
  point being unchanged.
* **the panel's own ReviewPage** (`local-review-page.spec.ts`): the local
  page loading and selecting the local questions; the editor's base being
  the snapshot and never the browse row; a save, a reread and an approval;
  the diagnostics of an unresolved question and its correction; an invalid
  draft saving with diagnostics and not being approved; two reviewers
  conflicting with the second one's draft kept and the reload being
  deliberate; a lost response retried exactly with one history event; no
  non-loopback request at all; the deferred controls being absent; and the
  production entry point not selecting the local transport.

The two suites use **separate seeded rows**, so neither can disturb the
other's state.

---

## The contract it holds to

* **The digest is the established one.** Per option: CRLF -> LF, then NFC; a
  lone carriage return is an error. The options are joined with a NUL byte,
  hashed with SHA-256, and truncated to 16 hex characters. The panel's
  TypeScript implementation is proven against frozen vectors produced by the
  backend's Python and SQL implementations - it is not a browser-specific
  digest. See `src/local-review/optListDigest.ts`.
* **The PATCH carries the reviewer's intent.** Untouched: omitted. Reverted
  to the source: an explicit null. Anything else, INCLUDING an empty string
  and an empty list: an explicit value.
* **A selection names its option list.** When the options change, the old
  selection stops naming them and the reviewer has to choose again; the panel
  never carries an old index over. The new selection carries the canonical
  digest of the options that are on screen.
* **The versions are the caller's.** The request carries the content
  revision, the decision sequence and the row version that were LOADED,
  together with the policy and taxonomy versions in force.
* **One request id per submission.** The submission is frozen when it is
  built. A retry is the SAME request - the same id, the same versions, the
  same payload - so the database can recognise it.
* **A conflict is not rebased.** On a 409 the draft is preserved, nothing is
  rebased, and the way on is a deliberate reload.
* **The read is the authority.** After a successful action the harness reads
  the row again rather than trusting its own state.
* **The review status and the approval-match state are different things.**
  A row can carry the status `approved` with no evidence at all; its
  approval-match state is then `none`, not `matched`.

---

## The one authorised change on the backend

`rehearsal_review_read.sql` returns the pipeline's **source** as well as the
effective content. Without it, an unresolved question has no content to
correct and the only way to see one would be a direct table read - which is
exactly what the read contract must not require.

The local application also accepts a browser from a narrow list of **loopback
development origins** (`127.0.0.1`/`localhost` on ports 5173, 4173 and 5273).
There is no wildcard and no hosted origin, and credentials are not allowed.

The local application also verifies the caller's token against the local
stack's **key set**: the local auth service signs with an asymmetric key, so
a verifier that only knows the symmetric secret would refuse every genuine
token the auth service issues.

---

## Handover

The backend side of this harness is committed in the PDFingestion checkout:

| Repository | Commit |
|---|---|
| `PDFingestion` | `fea1b7d8eacb866f9c1e2ad927d4283c2cceebcb` - *feat(approval): support the local browser review harness* |

That commit carries the local application's key-set token verification, the
staff read's `source` field, and the narrow local CORS with the harness
runner.

This panel commit follows it. The backend commit is **not** amended to
mention this one.
