import { describe, it, expect } from "vitest";
import { buildCodexLaunchCommand, buildLocalLaunchCommand } from "../src/launch-command";
import { buildRemoteLaunchCommand, makeTmuxName } from "../src/remote";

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

  it("starts fresh when the saved session's transcript is missing", () => {
    expect(
      buildLocalLaunchCommand({ ...base, resume: true, claudeSessionId: "abc-123", hasTranscript: false })
    ).toBe("clear && claude");
  });

  it("forks nothing when the transcript to fork from is missing", () => {
    expect(
      buildLocalLaunchCommand({ ...base, resume: true, fork: true, claudeSessionId: "abc-123", hasTranscript: false })
    ).toBe("clear && claude");
  });
});

describe("buildCodexLaunchCommand", () => {
  it("starts codex fresh, or resumes the newest conversation when reopening", () => {
    expect(buildCodexLaunchCommand(false)).toBe("clear && codex");
    expect(buildCodexLaunchCommand(true)).toBe("clear && codex resume --last");
  });
});

describe("remote launch per agent", () => {
  const remote = { host: "miciato", path: "/root/Lodestone", tmuxName: "obs-codex-x-ab12" };
  it("runs codex in tmux for codex tabs, ignoring any session id", () => {
    const cmd = buildRemoteLaunchCommand(remote, "abc-123", "codex");
    expect(cmd).toContain("codex; exec bash -l");
    expect(cmd).not.toContain("claude");
  });
  it("keeps claude --resume for claude tabs", () => {
    expect(buildRemoteLaunchCommand(remote, "abc-123")).toContain("claude --resume abc-123");
  });
  it("prefixes codex tmux names so tmux ls shows the agent", () => {
    expect(makeTmuxName("codex")).toMatch(/^obs-codex-[a-z0-9]+-[a-z0-9]+$/);
    expect(makeTmuxName()).toMatch(/^obs-[a-z0-9]+-[a-z0-9]+$/);
  });
});
