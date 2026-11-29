#!/usr/bin/env python3
"""Check the exercise library and plans, then build the catalog files.

  python3 scripts/build-catalog.py          rebuild the generated files
  python3 scripts/build-catalog.py --check  fail if anything is wrong or out of date

Generated (do not edit by hand):
  library/catalog.json, library/CATALOG.md, library/plans.json
"""
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "library"

# Allowed attribute values. To add one, add it here and in library/README.md.
BODY = ["legs", "glutes", "chest", "back", "shoulders", "arms", "core"]
ALLOWED = {
    "movement": ["squat", "hinge", "lunge", "push", "pull", "rotation", "jump"],
    "body_primary": BODY,
    "body_secondary": BODY,
    "equipment": ["barbell", "dumbbell", "plate", "cable", "bench", "band", "bodyweight"],
    "side": ["unilateral", "bilateral"],
    "load": ["weight-or-band", "none"],
    "emphasis": ["standard", "concentric", "eccentric", "isometric", "plyometric"],
}
LISTS = ["body_primary", "body_secondary", "equipment"]
REQUIRED = ["id", "name"] + list(ALLOWED) + ["source"]
SECTIONS = {
    "Form cue": "cue",
    "Instructions": "instructions",
    "Common mistakes": "mistakes",
    "Safety": "safety",
}

errors = []


def parse_exercise(folder):
    where = folder.relative_to(ROOT)
    for name in ["exercise.md", "clip.mp4", "poster.jpg"]:
        if not (folder / name).is_file():
            errors.append(f"{where}: missing {name}")
    md = folder / "exercise.md"
    if not md.is_file():
        return None
    match = re.match(r"---\n(.*?)\n---\n(.*)", md.read_text(encoding="utf-8"), re.S)
    if not match:
        errors.append(f"{where}: exercise.md must start with a block between --- lines")
        return None

    data = {}
    for line in match.group(1).splitlines():
        if not line.strip():
            continue
        key, colon, value = line.partition(":")
        key, value = key.strip(), value.strip()
        if not colon or key not in REQUIRED:
            errors.append(f"{where}: unknown attribute line '{line}'")
            continue
        if key in LISTS:
            if not (value.startswith("[") and value.endswith("]")):
                errors.append(f"{where}: {key} must be a list, such as [legs, core]")
                continue
            value = [v.strip() for v in value[1:-1].split(",") if v.strip()]
        data[key] = value

    for key in REQUIRED:
        if key not in data or (data[key] in ("", []) and key != "body_secondary"):
            errors.append(f"{where}: {key} is missing or empty")
    for key, allowed in ALLOWED.items():
        values = data.get(key, [])
        for value in values if isinstance(values, list) else [values]:
            if value and value not in allowed:
                errors.append(f"{where}: {key} '{value}' is not one of: {', '.join(allowed)}")

    sections = {field: "" for field in SECTIONS.values()}
    parts = re.split(r"^## +(.+?) *$", match.group(2), flags=re.M)
    if parts[0].strip():
        errors.append(f"{where}: text must go under a ## heading")
    for heading, text in zip(parts[1::2], parts[2::2]):
        if heading in SECTIONS:
            sections[SECTIONS[heading]] = text.strip()
        else:
            errors.append(f"{where}: unknown heading '## {heading}'")
    if not sections["cue"]:
        errors.append(f"{where}: '## Form cue' is empty")

    if not re.fullmatch(r"EX-\d{4}", data.get("id", "")):
        errors.append(f"{where}: id must look like EX-0001")
    elif not re.fullmatch(data["id"] + r"-[a-z0-9]+(-[a-z0-9]+)*", folder.name):
        errors.append(f"{where}: folder must be named {data['id']}-lowercase-name")

    data.update(sections)
    data["folder"] = "exercises/" + folder.name
    return data


def load_exercises():
    exercises, seen = [], {}
    for folder in sorted((LIBRARY / "exercises").iterdir()):
        if not folder.is_dir():
            continue
        data = parse_exercise(folder)
        if data is None:
            continue
        ident = data.get("id")
        if ident in seen:
            errors.append(f"{folder.name}: id {ident} is already used by {seen[ident]}")
        seen[ident] = folder.name
        exercises.append(data)
    return exercises


def text(value):
    return isinstance(value, str) and value.strip() != ""


def check_copy(plan, where):
    """The page shows a plan from its plan file alone, so the text it needs must be there."""
    hero = plan.get("hero")
    headline = hero.get("headline") if isinstance(hero, dict) else None
    if not (isinstance(headline, list) and len(headline) == 2 and all(map(text, headline))):
        errors.append(f"{where}: hero needs a headline of two lines")
    if not (isinstance(hero, dict) and text(hero.get("intro"))):
        errors.append(f"{where}: hero needs an intro")
    source = plan.get("source")
    if source is not None and not (isinstance(source, dict) and text(source.get("title")) and text(source.get("url"))):
        errors.append(f"{where}: source needs a title and a url")
    # A warm-up or cool-down is optional (the app has its own), but one that is there must be complete
    for key in ("warmup", "cooldown"):
        phase = plan.get(key)
        if phase is None:
            continue
        missing = [field for field in ("subtitle", "badge") if not (isinstance(phase, dict) and text(phase.get(field)))]
        steps = phase.get("steps") if isinstance(phase, dict) else None
        if not (isinstance(steps, list) and steps
                and all(isinstance(s, dict) and text(s.get("name")) and text(s.get("detail")) for s in steps)):
            missing.append("steps, each with a name and a detail")
        if missing:
            errors.append(f"{where}: {key} is only partly filled in; it needs {', '.join(missing)}")


def run_link(ident):
    """The shared workout page's address for a plan, relative to the app root. The same as PlanRules.link
    in app/plan.js: quote() here encodes exactly what encodeURIComponent does there."""
    return "workout.html?plan=" + quote(ident, safe="-_.!~*'()")


def check_plan_id(plan, folder, where):
    ident = plan.get("id")
    if not (isinstance(ident, str) and re.fullmatch(r"PL-\d{4}", ident)):
        errors.append(f"{where}: id must look like PL-0001")
    elif not re.fullmatch(re.escape(ident) + r"-[a-z0-9]+(-[a-z0-9]+)*", folder.name):
        errors.append(f"{where}: folder must be named {ident}-lowercase-name")
    former = plan.get("formerIds")
    if not (isinstance(former, list) and all(text(f) for f in former)):
        errors.append(f"{where}: formerIds must be a list of the plan's earlier IDs ([] if none)")
        plan["formerIds"] = []


def check_plan_ids(plans):
    """IDs are never reused: no two plans share one, and no plan takes another's former ID"""
    owner = {}
    for plan in plans:
        if plan["id"] in owner:
            errors.append(f"plan id {plan['id']} is used by two plans: {owner[plan['id']]} and {plan['file']}")
        owner.setdefault(plan["id"], plan["file"])
    listed = {}
    for plan in plans:
        for former in plan["formerIds"]:
            if former in owner:
                errors.append(f"{plan['file']}: former id {former} is the id of {owner[former]}")
            listed.setdefault(former, []).append(plan["file"])
    for former, files in listed.items():
        if len(files) > 1:
            errors.append(f"former id {former} is listed more than once, in {', '.join(files)}")


def load_plans(known_ids):
    plans = []
    for path in sorted((LIBRARY / "plans").glob("*/plan.json")):
        where = path.relative_to(ROOT)
        try:
            plan = json.loads(path.read_text(encoding="utf-8"))
            items = [item for block in plan["blocks"] for item in block["exercises"]]
            ids = [item["id"] for item in items]
            for item in items:
                if not (1 <= item["sets"] <= 8 and 1 <= item["reps"] <= 100):
                    errors.append(f"{where}: {item['id']} needs 1-8 sets and 1-100 reps")
            for ident in ids:
                if ident not in known_ids:
                    errors.append(f"{where}: {ident} is not in the library")
                if ids.count(ident) > 1:
                    errors.append(f"{where}: {ident} is listed more than once")
            if "page" in plan:
                errors.append(f"{where}: remove 'page'; every plan runs on the shared workout page")
            check_copy(plan, where)
            check_plan_id(plan, path.parent, where)
            plans.append({
                "id": plan["id"],
                "formerIds": plan["formerIds"],
                "title": plan["title"],
                "summary": plan["summary"],
                "url": run_link(plan["id"]),
                "file": str(path.relative_to(LIBRARY)),
                "exercises": ids,
            })
        except (ValueError, KeyError, TypeError) as problem:
            errors.append(f"{where}: cannot read plan ({type(problem).__name__}: {problem})")
    check_plan_ids(plans)
    return plans


def as_json(value):
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def catalog_markdown(exercises):
    lines = [
        "# Exercise catalog",
        "",
        "Generated by `scripts/build-catalog.py`. Edit each `exercise.md`, not this file.",
        "",
        "| ID | Name | Movement | Primary | Secondary | Equipment | Side | Emphasis |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for e in exercises:
        lines.append("| " + " | ".join([
            e["id"],
            f"[{e['name']}]({e['folder']}/exercise.md)",
            e["movement"],
            ", ".join(e["body_primary"]),
            ", ".join(e["body_secondary"]),
            ", ".join(e["equipment"]),
            e["side"],
            e["emphasis"],
        ]) + " |")
    return "\n".join(lines) + "\n"


def main():
    check = sys.argv[1:] == ["--check"]
    if sys.argv[1:] and not check:
        sys.exit(__doc__)
    exercises = load_exercises()
    plans = load_plans({e.get("id") for e in exercises})
    if errors:
        sys.exit("\n".join(errors) + f"\n{len(errors)} problem(s); nothing was written.")

    exercises.sort(key=lambda e: e["id"])
    outputs = {
        LIBRARY / "catalog.json": as_json({"attributes": ALLOWED, "exercises": exercises}),
        LIBRARY / "CATALOG.md": catalog_markdown(exercises),
        LIBRARY / "plans.json": as_json({"plans": plans}),
    }
    stale = [p for p, text in outputs.items()
             if not p.is_file() or p.read_text(encoding="utf-8") != text]
    if check and stale:
        names = ", ".join(str(p.relative_to(ROOT)) for p in stale)
        sys.exit(f"Out of date: {names}\nRun: python3 scripts/build-catalog.py")
    if not check:
        for path in stale:
            path.write_text(outputs[path], encoding="utf-8")
    print(f"OK: {len(exercises)} exercises, {len(plans)} plan(s)")


if __name__ == "__main__":
    main()
