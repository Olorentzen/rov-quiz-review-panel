"""Generate the FROZEN option-list digest vectors for the panel's tests.

WHAT THIS IS
------------
The panel binds an answer selection to the option list it refers to, using
the backend's canonical digest. This script freezes that contract into a
JSON file the panel's TypeScript tests read, so the two sides cannot drift
apart silently.

EVERY VECTOR IS COMPUTED TWICE
-------------------------------
Once by the Python content package (``content.effective.option_list_fingerprint``)
and once by the database's own ``review.opt_list_fingerprint``. The script
refuses to write the file unless the two agree, so a vector is never frozen
from one implementation alone.

HOW TO RUN IT
-------------
With the backend's own virtual environment, against the DISPOSABLE local
stack (the SQL side needs it):

    <PDFingestion>\\.venv\\Scripts\\python.exe scripts\\generate_digest_vectors.py \\
        --pdfingestion <PDFingestion> \\
        --out src\\local-review\\__tests__\\vectors\\opt-list-fingerprint.json

The generated file is committed. The script is only needed when the contract
itself changes, and then deliberately.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

#: The cases. Each one is a list of options; a case with a lone carriage
#: return is expected to be an ERROR in both implementations.
CASES: list[tuple[str, list[str]]] = [
    ("empty-list", []),
    ("one-option", ["Alpha"]),
    ("three-options", ["Isolate", "Reset", "Log"]),
    ("four-options", ["Isolate", "Reset", "Log", "Notify"]),
    ("five-options", ["A", "B", "C", "D", "E"]),
    ("empty-string-option", ["", "Beta", "", "Delta"]),
    ("repeated-options", ["Same", "Same", "Other", "Other"]),
    ("crlf-inside-an-option", ["First line\r\nSecond line", "Beta"]),
    ("crlf-at-the-end", ["Beta\r\n", "Gamma"]),
    ("unicode-nfc", ["Isoler le circuit", "Réinitialiser le contrôleur"]),
    ("unicode-nfd-is-normalised", ["Isoler le circuit", "Re\u0301initialiser le contro\u0302leur"]),
    ("emoji", ["Open \U0001F6E2\uFE0F hatch", "Close hatch"]),
    ("whitespace-is-kept", ["  padded  ", "Beta"]),
    ("case-is-kept", ["Alpha", "alpha", "ALPHA"]),
    ("nul-separator-is-the-join", ["a", "b", "c"]),
    ("lone-cr-in-first-option", ["Alpha\rBeta", "Gamma"]),
    ("lone-cr-in-last-option", ["Alpha", "Gamma\r"]),
]


def python_fingerprint(options: list[str]) -> tuple[str | None, str | None]:
    """The Python implementation's answer: ``(fingerprint, error)``."""
    from pdf_ingestion.content.effective import ContentError, option_list_fingerprint

    try:
        return option_list_fingerprint(options), None
    except ContentError as exc:
        return None, str(exc.args[0]) if exc.args else "error"


def sql_fingerprint(options: list[str]) -> tuple[str | None, str | None]:
    """The database implementation's answer: ``(fingerprint, error)``."""
    from pdf_ingestion.tests import local_stack

    payload = json.dumps(options, ensure_ascii=False)
    try:
        value = local_stack.query_text(
            "select review.opt_list_fingerprint("
            f"{local_stack.sql_literal(payload)}::jsonb);"
        )
    except local_stack.LocalStackUnavailable as exc:
        text = str(exc)
        if "lone_carriage_return" in text:
            return None, "lone_carriage_return"
        raise SystemExit(f"the local query failed unexpectedly: {text[:400]}")
    return (value or None), None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdfingestion", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    backend = Path(args.pdfingestion).resolve()
    sys.path.insert(0, str(backend / "src"))

    from pdf_ingestion.tests import local_stack

    identity = local_stack.require_local_stack()
    print(f"the target really is the disposable local stack: {identity}")

    vectors: list[dict[str, Any]] = []
    for name, options in CASES:
        py_value, py_error = python_fingerprint(options)
        sql_value, sql_error = sql_fingerprint(options)

        if (py_value is None) != (sql_value is None):
            raise SystemExit(
                f"{name}: the two implementations disagree about failure: "
                f"python error={py_error!r}, sql error={sql_error!r}"
            )
        if py_value is not None and py_value != sql_value:
            raise SystemExit(
                f"{name}: the two implementations disagree: "
                f"python={py_value!r}, sql={sql_value!r}"
            )

        entry: dict[str, Any] = {"name": name, "options": options}
        if py_value is None:
            entry["error"] = py_error or "error"
            entry["sql_error"] = sql_error or "error"
        else:
            entry["fingerprint"] = py_value
            entry["sql_fingerprint"] = sql_value
        vectors.append(entry)
        print(f"  {name}: {entry.get('fingerprint', entry.get('error'))}")

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "contract": {
            "name": "review.opt_list_fingerprint",
            "normalisation": "CRLF -> LF, then Unicode NFC; a lone CR is an error",
            "join": "NUL byte",
            "digest": "sha256 of the UTF-8 bytes, truncated to 16 hex characters",
            "implementations": [
                "pdf_ingestion.content.effective.option_list_fingerprint",
                "postgres review.opt_list_fingerprint",
            ],
        },
        "cases": vectors,
    }
    out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
