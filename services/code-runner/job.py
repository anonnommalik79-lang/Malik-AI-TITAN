"""The fixed entrypoint in an isolated job image. It never runs on the web host."""
import json
import os
import subprocess
import sys
from pathlib import Path

LANGUAGES = {
    "python": ("main.py", None, ["python3", "-I", "-B", "main.py"]),
    "javascript": ("main.mjs", None, ["node", "main.mjs"]),
    "typescript": ("main.mts", None, ["node", "--experimental-transform-types", "main.mts"]),
    "c": ("main.c", ["gcc", "-std=c17", "-O1", "main.c", "-o", "program"], ["./program"]),
    "cpp": ("main.cpp", ["g++", "-std=c++20", "-O1", "main.cpp", "-o", "program"], ["./program"]),
    "go": ("main.go", ["go", "build", "-o", "program", "main.go"], ["./program"]),
    "rust": ("main.rs", ["rustc", "--edition=2021", "main.rs", "-o", "program"], ["./program"]),
    "java": ("Main.java", ["javac", "-J-Xmx192m", "-J-XX:ActiveProcessorCount=1", "Main.java"], ["java", "-Xmx192m", "-XX:ActiveProcessorCount=1", "Main"]),
    "bash": ("main.sh", None, ["bash", "--noprofile", "--norc", "main.sh"]),
    "sql": ("main.sql", None, ["sqlite3", "-safe", "-batch", "-bail", "-init", "/dev/null", ":memory:"]),
    "r": ("main.R", None, ["Rscript", "--vanilla", "main.R"]),
}


def main():
    job = json.load(sys.stdin)
    language = job["language"]
    filename, compile_command, command = LANGUAGES[language]
    source = job["code"]
    Path(filename).write_text(source, encoding="utf-8")
    stdin = source if language == "sql" else job["stdin"]
    Path("stdin.txt").write_text(stdin, encoding="utf-8")
    environment = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": os.getcwd(),
        "TMPDIR": os.getcwd(),
        "LANG": "C.UTF-8",
        "GOCACHE": str(Path("gocache").resolve()),
        "GOPROXY": "off",
        "GOSUMDB": "off",
        "GOTOOLCHAIN": "local",
    }

    if compile_command:
        result = subprocess.run(compile_command, stdin=subprocess.DEVNULL, env=environment, check=False)
        if result.returncode:
            raise SystemExit(result.returncode if result.returncode > 0 else 128 - result.returncode)

    with open("stdin.txt", "rb") as data:
        os.dup2(data.fileno(), sys.stdin.fileno())
        os.execvpe(command[0], command, environment)


if __name__ == "__main__":
    main()
