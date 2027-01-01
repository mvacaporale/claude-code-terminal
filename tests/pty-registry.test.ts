import { describe, it, expect, vi } from "vitest";
import { closeAllPtys, closePty, livePtyCount, trackPty } from "../src/pty-registry";

function fakePty(pid: number, withDestroy = true) {
  let exit: (() => void) | null = null;
  const pty: any = {
    pid,
    kill: vi.fn(),
    onExit: (cb: () => void) => { exit = cb; return { dispose() {} }; },
    fireExit: () => exit?.(),
  };
  if (withDestroy) pty.destroy = vi.fn();
  return pty;
}

describe("pty registry", () => {
  it("closes the master fd with destroy and hangs up the process group", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const pty = fakePty(4242);
    trackPty(pty);
    closePty(pty);
    expect(killSpy).toHaveBeenCalledWith(-4242, "SIGHUP");
    expect(pty.destroy).toHaveBeenCalled();
    expect(livePtyCount()).toBe(0);
    killSpy.mockRestore();
  });

  it("falls back to kill when destroy is missing", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => { throw new Error("ESRCH"); });
    const pty = fakePty(7, false);
    closePty(pty);
    expect(pty.kill).toHaveBeenCalled();
    killSpy.mockRestore();
  });

  it("closeAllPtys closes every tracked pty; exited ones drop out by themselves", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const a = fakePty(1), b = fakePty(2), c = fakePty(3);
    [a, b, c].forEach(trackPty);
    c.fireExit();
    expect(livePtyCount()).toBe(2);
    closeAllPtys();
    expect(a.destroy).toHaveBeenCalled();
    expect(b.destroy).toHaveBeenCalled();
    expect(c.destroy).not.toHaveBeenCalled();
    expect(livePtyCount()).toBe(0);
    killSpy.mockRestore();
  });
});
