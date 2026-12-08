r"""批量去除人声，生成 (伴奏).mp3 到 E:\CloudMusic\music。

可重复运行：已生成且非空的目标文件会自动跳过。
日志：E:\CloudMusic\demucs_batch.log
"""

import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(r"E:\CloudMusic")
MUSIC = ROOT / "music"
LRC = ROOT / "lrc"
TMP = MUSIC / "htdemucs"
LOG = ROOT / "demucs_batch.log"
WORKERS = 4

SUFFIXES = ("(伴奏)", "（伴奏）", "-伴奏", "_伴奏", "(伴唱)", "（伴唱）")


def is_accompaniment(name: str) -> bool:
    lower = name.lower()
    return any(lower.endswith(s.lower()) for s in SUFFIXES)


def log(message: str) -> None:
    line = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}"
    print(line, flush=True)
    with LOG.open("a", encoding="utf-8") as handle:
        handle.write(line + "\n")


def process(src: Path) -> str:
    try:
        if src.stat().st_size == 0:
            log(f"SKIP 空文件: {src.name}")
            return "skip"

        target = MUSIC / f"{src.stem}(伴奏).mp3"
        if target.exists() and target.stat().st_size > 0:
            log(f"SKIP 已存在: {target.name}")
            return "skip"

        env = os.environ.copy()
        env["OMP_NUM_THREADS"] = "2"
        env["MKL_NUM_THREADS"] = "2"
        cmd = [
            sys.executable,
            "-m",
            "demucs",
            "--two-stems=vocals",
            "-n",
            "htdemucs",
            "--device",
            "cpu",
            "--mp3",
            "--mp3-preset",
            "5",
            "-o",
            str(MUSIC),
            str(src),
        ]
        log(f"START {src.name}")
        result = subprocess.run(
            cmd, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, env=env, check=False
        )
        if result.returncode != 0:
            log(f"FAIL demucs 失败: {src.name}")
            return "fail"

        produced = TMP / src.stem / "no_vocals.mp3"
        if not produced.exists():
            log(f"FAIL 未找到输出: {src.name}")
            return "fail"

        shutil.move(str(produced), str(target))
        shutil.rmtree(TMP / src.stem, ignore_errors=True)
        log(f"DONE {target.name}")
        return "ok"
    except Exception as exc:  # noqa: BLE001
        log(f"FAIL {src.name}: {exc}")
        return "fail"


def main() -> None:
    MUSIC.mkdir(parents=True, exist_ok=True)
    LRC.mkdir(parents=True, exist_ok=True)

    sources = [
        item
        for item in sorted(ROOT.glob("*.mp3"))
        if not is_accompaniment(item.stem)
    ]
    log(f"BATCH 开始，共 {len(sources)} 首，并发 {WORKERS}")

    counts = {"ok": 0, "skip": 0, "fail": 0}
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = {pool.submit(process, src): src for src in sources}
        for future in as_completed(futures):
            counts[future.result()] += 1

    if TMP.exists() and not any(TMP.iterdir()):
        TMP.rmdir()
    log(f"BATCH 结束: 成功 {counts['ok']}，跳过 {counts['skip']}，失败 {counts['fail']}")


if __name__ == "__main__":
    main()
