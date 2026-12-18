import { describe, expect, it } from "vitest";
import {
  ACCESS_COOKIE_NAME,
  ACCESS_HEADER_NAME,
  constantTimeEquals,
  readCookie,
  resolvePrincipal,
} from "../../core/auth/principal";
import { buildDocumentPathname, parseDocumentPathname, toSafeFileSegment } from "../../core/storage/types";
import { sanitizeDisplayName } from "../../core/documents/service";

const ID = "3f0c5c2e-8f4a-4f63-9a51-2b7d1c0e9a11";

describe("principal resolution", () => {
  const request = (headers: Record<string, string> = {}) => new Request("https://app.example/api/documents", { headers });

  it("uses the shared demo workspace when no access key is configured", () => {
    expect(resolvePrincipal(request(), undefined)).toEqual({
      id: "public-demo",
      workspaceId: "default",
      mode: "public-demo",
    });
  });

  it("requires the access key through the header or the httpOnly cookie", () => {
    expect(resolvePrincipal(request(), "s3cret-key")).toBeNull();
    expect(resolvePrincipal(request({ [ACCESS_HEADER_NAME]: "wrong" }), "s3cret-key")).toBeNull();
    expect(resolvePrincipal(request({ [ACCESS_HEADER_NAME]: "s3cret-key" }), "s3cret-key")?.mode).toBe("access-key");
    expect(
      resolvePrincipal(request({ cookie: `theme=dark; ${ACCESS_COOKIE_NAME}=s3cret-key` }), "s3cret-key")?.workspaceId,
    ).toBe("default");
  });

  it("compares secrets in constant time regardless of length", () => {
    expect(constantTimeEquals("abc", "abc")).toBe(true);
    expect(constantTimeEquals("abc", "abcd")).toBe(false);
  });

  it("parses cookies defensively", () => {
    expect(readCookie("a=1; b=two%20words", "b")).toBe("two words");
    expect(readCookie("a=%E0%A4%A", "a")).toBeNull();
    expect(readCookie(null, "a")).toBeNull();
  });
});

describe("document pathnames", () => {
  it("round-trips the server-validated pathname format", () => {
    const pathname = buildDocumentPathname("default", ID, "Q4 Incident Report (final).pdf");
    expect(pathname).toBe(`documents/default/${ID}/Q4-Incident-Report-final.pdf`);
    expect(parseDocumentPathname(pathname)).toEqual({
      workspaceId: "default",
      documentId: ID,
      safeFileName: "Q4-Incident-Report-final.pdf",
    });
  });

  it("rejects traversal, foreign prefixes, and non-PDF extensions", () => {
    expect(parseDocumentPathname(`documents/default/${ID}/../../etc/passwd.pdf`)).toBeNull();
    expect(parseDocumentPathname(`uploads/default/${ID}/a.pdf`)).toBeNull();
    expect(parseDocumentPathname(`documents/default/${ID}/a.exe`)).toBeNull();
    expect(parseDocumentPathname(`documents/default/not-a-uuid/a.pdf`)).toBeNull();
    expect(parseDocumentPathname(`documents/Default/${ID}/a.pdf`)).toBeNull();
  });

  it("produces safe file segments from any display name", () => {
    expect(toSafeFileSegment("../../secret.pdf")).toBe("secret");
    expect(toSafeFileSegment("Résumé 2026.PDF")).toBe("Resume-2026");
    expect(toSafeFileSegment("....pdf")).toBe("document");
  });

  it("keeps the display name but strips control characters and separators", () => {
    expect(sanitizeDisplayName("Quarterly\u0000 report/v2.pdf", "fallback.pdf")).toBe("Quarterly report-v2.pdf");
    expect(sanitizeDisplayName("   ", "fallback.pdf")).toBe("fallback.pdf");
  });
});
