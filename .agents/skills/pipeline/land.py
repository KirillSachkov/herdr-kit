#!/usr/bin/env python3
"""Merge a pull request only when its last commit passed every step of the pipeline.

The review and the verification happen in an agent's session, where GitHub cannot see them. `record`
leaves each as a commit status, so it belongs to one exact revision and a new commit starts without it.

The project's rules are in docs/agents/pipeline.json:
  "checks":  names of the GitHub Actions jobs that must be green, as `gh pr checks` prints them
  "product": globs of files that reach the running program, so the change is verified in it
  "prose":   globs of other texts that need neither review nor verification. Default: *.md
  "base":    the branch that receives changes. Default: main
In a glob * also matches "/", and "!" takes files out again: ["src/*", "!*.md"]. The last match wins.
"""
import argparse
from fnmatch import fnmatchcase
import json
from pathlib import Path
import subprocess
import sys

# Instructions steer every later change, so they are reviewed like code, whatever the project calls prose.
INSTRUCTIONS = ["AGENTS*.md", "*/AGENTS*.md", "CLAUDE*.md", "*/CLAUDE*.md", "CODING_STANDARDS.md", "docs/agents/*", ".agents/*", ".claude/*",
                "SKILL.md", "*/SKILL.md"]
STEPS = {"review": "ревью", "verify": "проверка в программе"}
ACTIONS_APP = 15368


def matches(path, globs):
    found = False
    for glob in globs:
        if fnmatchcase(path, glob.removeprefix("!")):
            found = not glob.startswith("!")
    return found


def needs(paths, rules):
    """The steps this change has to pass besides CI."""
    if any(matches(path, rules["product"]) for path in paths):
        return ["review", "verify"]
    prose = rules.get("prose", ["*.md"])
    return [] if paths and all(matches(path, prose) and not matches(path, INSTRUCTIONS) for path in paths) else ["review"]


def refusals(pull, paths, runs, statuses, rules, retargeted=""):
    """Why the change may not merge. What ran before `retargeted` judged the difference from another base."""
    found, base = [], rules.get("base", "main")
    if pull["state"] != "OPEN":
        found.append("PR уже закрыт или влит")
    if pull["isDraft"]:
        found.append("PR – черновик: он ждёт слова владельца или ещё не готов")
    if pull["baseRefName"] != base:
        found.append(f"PR направлен не в {base}")
    if pull["mergeable"] == "CONFLICTING":
        found.append(f"Есть конфликт с {base}")
    elif pull["mergeable"] != "MERGEABLE":
        found.append("GitHub ещё не подтвердил возможность слияния")
    for name in rules["checks"]:
        # One job may run for a push and for the pull request, and in two workflows: each newest run counts.
        newest = {}
        for run in sorted(runs, key=lambda run: run["id"]):
            if run["name"] == name and run["created_at"] >= retargeted:
                newest[run["workflow"], run["event"]] = run
        if not newest:
            found.append(f"CI «{name}» ещё идёт или не запускался"
                         + (" после смены базы: если прогона нет, закрой и открой PR" if retargeted else ""))
        found += [f"CI «{name}» не зелёный: {run['conclusion'] or run['status']}" for run in newest.values()
                  if run["conclusion"] != "success"]
    # GitHub returns the newest status of each context.
    recorded = {status["context"]: status for status in statuses if status["created_at"] >= retargeted}
    for step in needs(paths, rules):
        status = recorded.get(step)
        if not status:
            found.append(f"Нет записи «{STEPS[step]}» для этого коммита")
        elif status["state"] != "success":
            found.append(f"Не пройдена {STEPS[step]}: " + (status["description"] or status["state"]))
    return found


def output(*command):
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit("Команда " + " ".join(command[:3]) + " завершилась с ошибкой: " + result.stderr.strip()[-600:])
    return result.stdout.strip()


def rows(path, query):
    """Every page of an answer, one JSON object a line."""
    return [json.loads(line) for line in output("gh", "api", "repos/{owner}/{repo}/" + path, "--paginate", "--jq", query).splitlines()]


def read_rules():
    file = Path(output("git", "rev-parse", "--show-toplevel")) / "docs/agents/pipeline.json"
    try:
        rules = json.loads(file.read_text(encoding="utf-8"))
        if not (rules["checks"] and all(isinstance(rules[key], list) for key in ("checks", "product"))):
            raise ValueError("checks и product – непустой список проверок и список путей")
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SystemExit(f"Не читаются правила слияния {file}: {error!r}. Их пишет скилл setup-project") from None
    return rules


def read_pull(number):
    fields = "number,state,isDraft,baseRefName,baseRefOid,headRefOid,mergeable"
    return json.loads(output("gh", "pr", "view", *([number] if number else []), "--json", fields))


def inspect(number):
    rules, pull = read_rules(), read_pull(number)
    base, head = pull["baseRefOid"], pull["headRefOid"]
    # A same-branch advance creates no retarget event. Require the checked head to include the base.
    relation = output("gh", "api", f"repos/{{owner}}/{{repo}}/compare/{base}...{head}?per_page=1", "--jq", ".status")
    commit = "commits/" + head
    paths = rows(f"pulls/{pull['number']}/files?per_page=100", ".[] | .filename, (.previous_filename // empty) | tojson")
    # A run judges the base it was created with, and a repeated run keeps it. Its jobs may start much later.
    origin = {run["suite"]: run for run in rows(f"actions/runs?head_sha={head}&per_page=100",
              ".workflow_runs[] | {suite: .check_suite_id, workflow: .workflow_id, event, created_at} | tojson")}
    runs = [{**run, **origin[run["suite"]]} for run in rows(commit + "/check-runs?per_page=100",
            f".check_runs[] | select(.app.id == {ACTIONS_APP}) | {{id, name, status, conclusion, suite: .check_suite.id}} | tojson")
            if run["suite"] in origin]
    statuses = rows(commit + "/status?per_page=100", ".statuses[] | {context, state, description, created_at} | tojson")
    changes = rows(f"issues/{pull['number']}/events?per_page=100",
                   '.[] | select(.event | IN("base_ref_changed", "automatic_base_change_succeeded")) | .created_at | tojson')
    found = refusals(pull, paths, runs, statuses, rules, max(changes, default=""))
    if relation != "ahead":
        found.append(f"Сверь ветку PR с {pull['baseRefName']} {base[:8]}. Включи текущую базу в PR "
                     "и проверь совместный результат на новом коммите")
    print(f"PR #{pull['number']}, коммит {head[:8]}, база {base[:8]}. Кроме CI нужны: "
          + (", ".join(STEPS[step] for step in needs(paths, rules)) or "ничего"))
    for status in statuses:
        if status["context"] in STEPS:
            print(f"  {STEPS[status['context']]}: {status['state']} – {status['description']}")
    if not found and read_pull(str(pull["number"])) != pull:
        found.append("PR изменился во время проверки. Сверь новую базу и результат")
    for reason in found:
        print("Отказ: " + reason, file=sys.stderr)
    return pull, found


def record(step, judged, text, state, number=None):
    head = read_pull(number)["headRefOid"]
    if len(judged) < 8 or not head.startswith(judged):
        raise SystemExit(f"Проверен коммит {judged[:8]}, а последний коммит PR – {head[:8]}. Проверь новый коммит")
    if len(text) > 140:
        raise SystemExit("GitHub хранит до 140 знаков, подробности оставь в PR")
    output("gh", "api", "repos/{owner}/{repo}/statuses/" + head, "-f", "context=" + step, "-f", "state=" + state, "-f", "description=" + text)
    print(f"Записано для {head[:8]}: {STEPS[step]} – {text}")


def merge(number):
    pull, found = inspect(number)
    if found:
        raise SystemExit(1)
    output("gh", "pr", "merge", str(pull["number"]), "--merge", "--match-head-commit", pull["headRefOid"])
    confirm_merge(pull)


def confirm_merge(pull):
    """The host can still move the base after our last read. Verify the merge before any separate release."""
    done = json.loads(output("gh", "pr", "view", str(pull["number"]), "--json", "state,mergeCommit,baseRefName"))
    if done["state"] != "MERGED":
        raise SystemExit("GitHub не подтвердил слияние: " + done["state"])
    oid = done["mergeCommit"]["oid"]
    commits = "repos/{owner}/{repo}/git/commits/"
    try:
        actual = json.loads(output("gh", "api", commits + oid))
        judged = json.loads(output("gh", "api", commits + pull["headRefOid"]))
        parents = [parent["sha"] for parent in actual["parents"]]
        tree = judged["tree"]["sha"]
        matches_head = tree and actual["tree"]["sha"] == tree
    except (SystemExit, ValueError, KeyError, TypeError) as error:
        raise SystemExit(f"Слияние {oid} уже прошло. Останови выпуск – результат не подтверждён: {error}") from None
    if (done["baseRefName"] != pull["baseRefName"] or parents != [pull["baseRefOid"], pull["headRefOid"]]
            or not matches_head):
        raise SystemExit(f"Слияние {oid} уже прошло. Останови выпуск – ветка, родители или дерево отличаются от проверенных")
    print("Влито: " + oid)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Допуск PR к слиянию")
    actions = parser.add_subparsers(dest="action", required=True)
    for name, about in (("check", "показать, чего не хватает"), ("merge", "проверить и влить")):
        actions.add_parser(name, help=about).add_argument("number", nargs="?", help="номер PR, по умолчанию PR этой ветки")
    note = actions.add_parser("record", help="записать пройденный шаг для последнего коммита PR")
    note.add_argument("step", choices=STEPS)
    note.add_argument("commit", help="коммит, который проверяли: его называет отчёт проверяющего")
    note.add_argument("text", help="кто и что проверил, до 140 знаков")
    note.add_argument("--failed", dest="state", action="store_const", const="failure", default="success", help="шаг не пройден")
    note.add_argument("--pr", dest="number", help="номер PR, по умолчанию PR этой ветки")
    args = parser.parse_args()
    if args.action == "record":
        record(args.step, args.commit, args.text, args.state, args.number)
    elif args.action == "merge":
        merge(args.number)
    elif inspect(args.number)[1]:
        raise SystemExit(1)
