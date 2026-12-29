"""Release SluurpHQ's commercial plugins: each compiled, obfuscated and sealed into a registry, its key registered.

    SLUURP_PUBLISHER_KEY=SLUURP-PUBLISHER-... python scripts/release.py --registry ../sluurp-plugins [names...]

Each plugin is released with `sluurp plugin release NAME --registry REG --source NAME`, in the order they depend
on each other. SLUURP_KEYS names the key service (sluurp.org unless set). Nothing is pushed: the registry's commits
and tags are yours to push.
"""
import argparse, os, pathlib, subprocess, sys

HERE = pathlib.Path(__file__).resolve().parent.parent
# What the others import first.
ORDER = ["studio", "storyboard", "hawkeye", "calls", "payments", "board", "billing", "billing-be", "pages", "licenses", "store"]


def main():
    p = argparse.ArgumentParser(description="Release the commercial plugins, sealed")
    p.add_argument("names", nargs="*", help="which (all when none)")
    p.add_argument("--registry", required=True, help="the registry checkout to release into")
    p.add_argument("--sluurp", default=os.environ.get("SLUURP", "sluurp"), help="the sluurp binary")
    a = p.parse_args()
    if not os.environ.get("SLUURP_PUBLISHER_KEY"):
        sys.exit("set SLUURP_PUBLISHER_KEY: SluurpHQ's publisher licence (licenses.py publisher sluurp \"Sluurp\")")
    names = [n for n in ORDER if not a.names or n in a.names]
    for name in names:
        print(f"releasing {name}")
        subprocess.run([a.sluurp, "plugin", "release", name, "--registry", a.registry, "--source", str(HERE / name)], check=True)


if __name__ == "__main__":
    main()
