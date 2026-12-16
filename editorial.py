"""Checks shared by the offline review queue and the production importer."""
import datetime
import hashlib
import json
import re
from urllib.parse import urlsplit


def fingerprint(entry):
    return hashlib.sha256(json.dumps(entry, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _day(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("expected a YYYY-MM-DD review date")
    try:
        day = datetime.date.fromisoformat(value)
    except ValueError:
        raise ValueError("expected a YYYY-MM-DD review date") from None
    if day > datetime.datetime.now(datetime.timezone.utc).date():
        raise ValueError("future review date")
    return day


def _check_partial_date(value, field):
    if not re.fullmatch(r"[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?", value):
        raise ValueError(f"invalid {field}")
    try:
        # Use the first day only to validate the known calendar components.
        datetime.date.fromisoformat(value + "-01" * (2 - value.count("-")))
    except ValueError:
        raise ValueError(f"invalid {field}") from None


def check_review(entry):
    """Unmarked historical records have unknown provenance. Holds have no verdict."""
    if "review" not in entry:
        return None
    review = entry["review"]
    if not isinstance(review, dict) or review.get("kind") not in ("human", "automated", "hold"):
        raise ValueError("unknown review kind")
    day = _day(review.get("date"))
    for field in ("title", "date_made", "reasoning"):
        if not isinstance(entry.get(field), str) or not entry[field].strip():
            raise ValueError(f"missing {field}")
    for field in ("institution", "deadline", "measure"):
        if field in review and not isinstance(review[field], str):
            raise ValueError(f"invalid {field}")
    _check_partial_date(entry["date_made"], "date_made")
    if "deadline" in review:
        _check_partial_date(review["deadline"], "deadline")
    if entry["date_made"] > day.isoformat():
        raise ValueError("review predates commitment")
    if not isinstance(review.get("corrections", []), list):
        raise ValueError("invalid correction history")
    previous = datetime.date.min
    for item in review.get("corrections", []):
        if not isinstance(item, dict) or not isinstance(item.get("note"), str) or not item["note"].strip():
            raise ValueError("empty correction")
        previous_day = _day(item.get("date"))
        if not previous <= previous_day <= day:
            raise ValueError("corrections must be chronological and no later than review")
        previous = previous_day
    if review["kind"] == "hold":
        if entry.get("status") is not None or entry.get("confidence_score") is not None:
            raise ValueError("held claims must have no status or confidence")
        if not review.get("corrections"):
            raise ValueError("held claims require a withdrawal note")
        return day
    if entry.get("status") not in {"kept", "broken", "compromise", "in_progress", "no_action"}:
        raise ValueError("missing or invalid verdict")
    score = entry.get("confidence_score")
    if type(score) not in (float, int) or not 0 <= score <= 1:
        raise ValueError("confidence must be a number from 0 to 1")
    evidence = entry.get("key_evidence")
    if not isinstance(evidence, list) or not evidence or any(
        not isinstance(f, str) or not f.strip() or re.fullmatch(r"\[?[SR]\d+\]?", f.strip()) for f in evidence
    ):
        raise ValueError("provide concrete evidence instead of source IDs")
    urls = entry.get("source_url")
    distinct = set()
    for role in ("commitment", "outcome"):
        url = review.get(role)
        if not isinstance(url, str) or not isinstance(urls, list) or url not in urls:
            raise ValueError(f"missing {role} citation")
        parsed = urlsplit(url)
        host = (parsed.hostname or "").lower().rstrip(".")
        if parsed.scheme != "https" or not host or host == "wikipedia.org" or host.endswith(".wikipedia.org"):
            raise ValueError(f"invalid {role} citation")
        distinct.add((host, parsed.path.rstrip("/"), parsed.query))
    if len(distinct) < 2:
        raise ValueError("separate commitment and outcome sources required")
    return day


def check_publication(path, legacy):
    """Only unchanged historical records may lack a source-role audit."""
    for entry in json.loads(path.read_text(encoding="utf-8")):
        if not entry.get("title"):
            if set(entry) <= {"id", "note", "source_url"}:
                continue
            raise ValueError(f"{path}: missing title")
        key = f"{path.stem}:{entry['id']}"
        if check_review(entry) is None and legacy.get(key) != fingerprint(entry):
            raise ValueError(f"{key}: new or changed record needs dated review evidence or a hold")
