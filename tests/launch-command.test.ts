import { describe, it, expect } from "vitest";
import { buildCodexLaunchCommand, buildLocalLaunchCommand } from "../src/launch-command";
import { buildRemoteLaunchCommand, makeTmuxName, remoteDir } from "../src/remote";

const base = { initialInput: undefined, resume: false, fork: false, claudeSessionId: null, isFirstSession: false };

describe("buildLocalLaunchCommand", () => {
  it("forks with --fork-session when resuming a session with a fork request", () => {
    expect(
      buildLocalLaunchCommand({ ...base, resume: true, fork: true, claudeSessionId: "abc-123" })
    ).toBe("clear && claude --resume abc-123 --fork-session");
  });

  it("resumes without --fork-session for a normal restore", () => {
    expect(
      buildLocalLaunchCommand({ ...base, resume: true, fork: false, claudeSessionId: "abc-123" })
    ).toBe("clear && claude --resume abc-123");
  });

  it("ignores fork when there is no session id to fork from", () => {
    expect(buildLocalLaunchCommand({ ...base, resume: true, fork: true, claudeSessionId: null })).toBe(
      "clear && claude"
    );
  });

  it("starts fresh, not --continue, when resuming a tab with no recorded id", () => {
    expect(buildLocalLaunchCommand({ ...base, resume: true, claudeSessionId: null })).toBe("clear && claude");
    expect(
      buildLocalLaunchCommand({ ...base, resume: true, claudeSessionId: null, isFirstSession: true })
    ).toBe("clear && claude");
  });

  it("continues on the first session", () => {
    expect(buildLocalLaunchCommand({ ...base, isFirstSession: true })).toBe("clear && claude --continue");
  });

  it("starts fresh for a review session with initial input, even if fork is set", () => {
    expect(
      buildLocalLaunchCommand({ ...base, initialInput: "hi", resume: true, fork: true, claudeSessionId: "abc" })
    ).toBe("clear && claude");
  });

  it("starts a plain session otherwise", () => {
    expect(buildLocalLaunchCommand(base)).toBe("clear && claude");
  });
});

describe("fork commands", () => {
  const id = "01a2d1ed-2bc4-70f2-ac59-35d269d83995";
  it("forks Codex with codex fork, locally and in tmux", () => {
    expect(buildCodexLaunchCommand(true, id, true)).toBe(`clear && codex fork ${id}`);
    expect(buildRemoteLaunchCommand({ host: "h", path: "~/V", tmuxName: "obs-codex-x" }, id, "codex", false, false, true)).toContain(`codex fork ${id}`);
  });
  it("forks remote Claude with --fork-session", () => {
    expect(buildRemoteLaunchCommand({ host: "h", path: "~/V", tmuxName: "obs-x" }, id, "claude", false, false, true)).toContain(`claude --resume ${id} --fork-session`);
    expect(buildRemoteLaunchCommand({ host: "h", path: "~/V", tmuxName: "obs-x" }, id, "claude")).not.toContain("--fork-session");
  });
});

describe("buildCodexLaunchCommand", () => {
  it("starts codex fresh, or resumes the newest conversation when reopening", () => {
    expect(buildCodexLaunchCommand(false)).toBe("clear && codex");
    expect(buildCodexLaunchCommand(true)).toBe("clear && codex resume --last");
    expect(buildCodexLaunchCommand(true, "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"))
      .toBe("clear && codex resume 0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b");
    expect(buildCodexLaunchCommand(false, "x; rm -rf /")).toBe("clear && codex");
  });
});

describe("remote launch per agent", () => {
  const remote = { host: "miciato", path: "/root/Lodestone", tmuxName: "obs-codex-x-ab12" };
  it("runs codex in tmux for codex tabs, resuming a known conversation", () => {
    expect(buildRemoteLaunchCommand(remote, null, "codex")).toContain("; codex; exec bash -l");
    const cmd = buildRemoteLaunchCommand(remote, "abc-123", "codex");
    expect(cmd).toContain("codex resume abc-123; exec bash -l");
    expect(cmd).not.toMatch(/claude (--resume|;)/);
  });

  it("asks tmux for 24-bit color, tells Claude the theme, and hides the status bar", () => {
    const light = buildRemoteLaunchCommand(remote, null, "claude", false, false);
    expect(light).toContain("tmux -T RGB new-session -A");
    expect(light).toContain("-e CLAUDE_CODE_TMUX_TRUECOLOR=1");
    expect(light).toContain("COLORFGBG=0;15");
    expect(light).toContain(`\\; set-option -t ${remote.tmuxName} status off`);
    expect(buildRemoteLaunchCommand(remote, null, "claude", false, true)).toContain("COLORFGBG=15;0");
  });
  it("keeps claude --resume for claude tabs", () => {
    expect(buildRemoteLaunchCommand(remote, "abc-123")).toContain("claude --resume abc-123");
  });
  it("prefixes codex tmux names so tmux ls shows the agent", () => {
    expect(makeTmuxName("codex")).toMatch(/^obs-codex-[a-z0-9]+-[a-z0-9]+$/);
    expect(makeTmuxName()).toMatch(/^obs-[a-z0-9]+-[a-z0-9]+$/);
  });
});

describe("remote working directory", () => {
  it("expands a leading ~ on the remote instead of quoting it literally", () => {
    expect(remoteDir("~/Lodestone")).toBe(`"$HOME"/'Lodestone'`);
    expect(remoteDir("~")).toBe(`"$HOME"`);
    expect(remoteDir("/root/Lodestone")).toBe(`'/root/Lodestone'`);
  });
  it("cds into the folder inside the pane too, so a bad path is visible", () => {
    const cmd = buildRemoteLaunchCommand({ host: "miciato", path: "~/Lodestone", tmuxName: "obs-a-b" }, null, "codex");
    expect(cmd).toContain("cd");
    expect(cmd).toContain("Remote working directory not found");
    expect(cmd).toContain("$HOME");
  });
});

describe("mosh", () => {
  const remote = { host: "miciato", path: "/root/Lodestone", tmuxName: "obs-a-b" };
  it("uses mosh with sh -c and falls back to ssh when mosh is missing", () => {
    const cmd = buildRemoteLaunchCommand(remote, null, "claude", true);
    expect(cmd).toContain("command -v mosh");
    expect(cmd).toContain("LC_ALL=en_US.UTF-8 mosh 'miciato' -- sh -c");
    expect(cmd).toContain("ssh -t 'miciato'");
  });
  it("stays plain ssh by default", () => {
    expect(buildRemoteLaunchCommand(remote)).not.toContain("mosh");
  });
});
