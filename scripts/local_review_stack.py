"""Prepare the DISPOSABLE local stack for the panel's browser harness.

WHAT THIS DOES
--------------
1. Verifies that the target really is the disposable local stack. It refuses
   to run against anything else.
2. Builds the rehearsal environment: the baseline, the legacy rows, the
   migration, the operations, the staff read, the policy definitions and the
   staff shadow.
3. Seeds the harness's OWN rows, so a browser run never touches the rows the
   backend's tests share.
4. Creates REAL local auth users through the local auth service's admin API
   and signs them in, so the tokens the browser uses are tokens the local
   auth service issued. There is no hardcoded token and no signing secret in
   the panel's source.
5. Seeds the staff shadow for those users: one APPROVED reviewer, one
   UNAPPROVED reviewer and one ordinary user who is not staff at all.
6. Writes the harness manifest - the credentials, the ports and the question
   ids - to a file that is NOT committed.

HOW TO RUN IT
-------------
With the backend's own virtual environment:

    <PDFingestion>\\.venv\\Scripts\\python.exe scripts\\local_review_stack.py setup \\
        --pdfingestion <PDFingestion> --out local-review-harness.json

    <PDFingestion>\\.venv\\Scripts\\python.exe scripts\\local_review_stack.py teardown \\
        --pdfingestion <PDFingestion> --manifest local-review-harness.json
"""

from __future__ import annotations

import argparse
import json
import secrets
import sys
import uuid
from pathlib import Path
from typing import Any

#: The ports the harness uses. They are loopback ports, and nothing else.
API_PORT = 8001
PANEL_PORT = 5273

#: The local auth service's own address.
LOCAL_SUPABASE_URL = "http://127.0.0.1:54321"

#: The rows the harness owns: one per browser scenario, so that no scenario
#: depends on another one's state. They are seeded per run and deleted again.
#:
#: The ``page-`` rows belong to the PANEL's own ReviewPage suite; the others
#: belong to the contract screen's suite. The two suites share the same
#: database, so they must not share the same ROWS.
#:
#: ``unresolved`` means the row carries an edited option list with NO bound
#: answer selection, so its content does not resolve.
HARNESS_QUESTIONS: dict[str, tuple[str, bool]] = {
    "plain": ("local-harness-plain", False),
    "edit": ("local-harness-edit", False),
    "intent": ("local-harness-intent", False),
    "options": ("local-harness-options", False),
    "unresolved": ("local-harness-unresolved", True),
    "unresolvedReject": ("local-harness-unresolved-reject", True),
    "invalid": ("local-harness-invalid", False),
    "conflict": ("local-harness-conflict", False),
    "retry": ("local-harness-retry", False),
    "pageEdit": ("local-harness-page-edit", False),
    "pageUnresolved": ("local-harness-page-unresolved", True),
    "pageInvalid": ("local-harness-page-invalid", False),
    "pageConflict": ("local-harness-page-conflict", False),
    "pageRetry": ("local-harness-page-retry", False),
    "apiEdit": ("local-harness-api-edit", False),
    "apiConflict": ("local-harness-api-conflict", False),
    "apiRetry": ("local-harness-api-retry", False),
}

_BASE_COLUMNS = """
  id, question_id, job_id, manual_id, manual_name, review_status, triage_status,
  source_quote, subsystem_category, subsystem_label, stem, options,
  correct_answer, correct_answer_index, explanation, difficulty, min_rank,
  tags, learning_categories, updated_at
"""


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _json_literal(value: Any) -> str:
    return _literal(json.dumps(value, ensure_ascii=False)) + "::jsonb"


def _seed_rows(local_stack: Any) -> None:
    """The harness's own rows, in the rehearsal's baseline table."""
    edited_options = [
        "Isolate the circuit",
        "Reset the controller",
        "Log the fault",
        "Notify the bridge",
    ]

    for index, (key, (question_id, unresolved)) in enumerate(
        HARNESS_QUESTIONS.items(), start=1
    ):
        local_stack.psql(
            f"delete from rehearsal_review.review_questions "
            f"where question_id = {_literal(question_id)};"
        )
        columns = _BASE_COLUMNS + ", edited_stem, edited_options, edited_explanation"
        values = ", ".join(
            [
                _literal(f"qrev_localharness{index:02d}"),
                _literal(question_id),
                _literal("local-harness-run"),
                _literal("local-harness-manual"),
                _literal("Local Harness Manual"),
                _literal("unreviewed"),
                _literal("needs_review"),
                _literal("Reset the controller before continuing."),
                _literal("electrical_and_pdu"),
                _literal("Electrical and PDU"),
                _literal("What is the correct action before activation?"),
                _json_literal(["Isolate", "Reset", "Log", "Notify"]),
                _literal("Reset"),
                "1",
                _literal("Resetting clears the transient fault."),
                _literal("medium"),
                _literal("pilot_2"),
                _json_literal(["hydraulics"]),
                _json_literal(["troubleshooting"]),
                _literal("2026-05-01T09:00:00+00:00"),
                "null",
                _json_literal(edited_options) if unresolved else "null",
                "null",
            ]
        )
        code, out, err = local_stack.psql(
            f"insert into rehearsal_review.review_questions ({columns}) values ({values});"
        )
        if code != 0:
            raise SystemExit(f"could not seed {question_id}: {(out + err)[:400]}")

        if unresolved:
            # The projection, for the row that carries legacy edits. It is the
            # same function the environment's own projection uses.
            local_stack.psql(
                f"select approval.rehearsal_project_legacy_row({_literal(question_id)});"
            )


def _create_users(local_stack: Any) -> dict[str, dict[str, str]]:
    """Real local users, and the staff shadow that goes with them."""
    suffix = uuid.uuid4().hex[:10]
    password = secrets.token_urlsafe(18)
    created: dict[str, dict[str, str]] = {}

    for key, email in (
        ("reviewer", f"local-harness-reviewer-{suffix}@local.test"),
        ("unapproved", f"local-harness-unapproved-{suffix}@local.test"),
        ("ordinary", f"local-harness-ordinary-{suffix}@local.test"),
    ):
        user_id, _token = local_stack.create_local_auth_user(email, password)
        created[key] = {
            "id": user_id,
            "email": email,
            "password": password,
        }

    # The staff shadow: the APPROVED reviewer may act, the UNAPPROVED one may
    # not, and the ordinary user is not staff at all. This is what the
    # DATABASE checks.
    local_stack.psql(
        "insert into approval.staff (auth_user_id, role, approved) values "
        f"({_literal(created['reviewer']['id'])}, 'reviewer', true), "
        f"({_literal(created['unapproved']['id'])}, 'reviewer', false) "
        "on conflict (auth_user_id) do update set "
        "role = excluded.role, approved = excluded.approved;"
    )

    # The PROFILES rows: the authoritative record the API's own authentication
    # boundary reads (the role AND the approved flag). public.profiles.id is
    # a foreign key to auth.users(id), so the profile's id IS the auth user's
    # id.
    for key, role, approved in (
        ("reviewer", "reviewer", True),
        ("unapproved", "reviewer", False),
        ("ordinary", "ordinary", True),
    ):
        user_id = created[key]["id"]
        local_stack.psql(
            "insert into public.profiles (id, auth_user_id, role, approved) "
            f"values ({_literal(user_id)}, {_literal(user_id)}, {_literal(role)}, "
            f"{'true' if approved else 'false'}) "
            "on conflict (auth_user_id) do update set "
            f"role = excluded.role, approved = excluded.approved;"
        )
    return created


def setup(args: argparse.Namespace) -> int:
    backend = Path(args.pdfingestion).resolve()
    sys.path.insert(0, str(backend / "src"))

    from pdf_ingestion.tests import local_stack
    from pdf_ingestion.tests.test_approval_rehearsal import build_environment

    identity = local_stack.require_local_stack()
    print(f"the disposable local stack: {identity}")

    build_environment()
    print("the rehearsal environment is built")

    _seed_rows(local_stack)
    print(f"the harness rows are seeded: {', '.join(HARNESS_QUESTIONS)}")

    users = _create_users(local_stack)
    print("the local auth users are created and the staff shadow is seeded")

    manifest = {
        "apiBase": f"http://127.0.0.1:{API_PORT}",
        "panelUrl": f"http://127.0.0.1:{PANEL_PORT}/local-review.html",
        "productionPanelUrl": f"http://127.0.0.1:{PANEL_PORT}/index.html",
        "supabaseUrl": LOCAL_SUPABASE_URL,
        # The anon key the browser presents to the LOCAL auth service. It is
        # minted from the disposable stack's own secret, for this run only,
        # and it is never committed.
        "anonKey": local_stack.mint_local_jwt("anon"),
        "users": users,
        "questions": {
            key: question_id
            for key, (question_id, _unresolved) in HARNESS_QUESTIONS.items()
        },
    }
    out = Path(args.out)
    out.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    return 0


def teardown(args: argparse.Namespace) -> int:
    backend = Path(args.pdfingestion).resolve()
    sys.path.insert(0, str(backend / "src"))

    from pdf_ingestion.tests import local_stack

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))

    for question_id in manifest.get("questions", {}).values():
        local_stack.psql(
            "delete from rehearsal_review.review_questions "
            f"where question_id = {_literal(question_id)};"
        )
    for user in manifest.get("users", {}).values():
        local_stack._delete_local_user(user["id"])
    print("the harness rows and the local auth users are removed")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["setup", "teardown"])
    parser.add_argument("--pdfingestion", required=True)
    parser.add_argument("--out", default="local-review-harness.json")
    parser.add_argument("--manifest", default="local-review-harness.json")
    args = parser.parse_args()
    if args.mode == "setup":
        return setup(args)
    return teardown(args)


if __name__ == "__main__":
    raise SystemExit(main())
