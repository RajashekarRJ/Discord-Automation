import { describe, expect, it } from "vitest";
import { classifyOpportunity, opportunityCandidate, opportunityCommercialHint } from "../src/opportunity-rules.js";

describe("paid work and profit initiative matching", () => {
  it("keeps title-assisted requests with actual commercial terms and normalized evidence eligible for the fast query", () => {
    for (const body of ["Fixed-price work. Please share your portfolio.", "時給で開発。連絡してください。", "Ｐａｉｄ work. Please share your portfolio.", "This is p\u200baid work, send your portfolio."]) {
      expect(opportunityCommercialHint.test(body)).toBe(true);
      expect(classifyOpportunity(body, "Hiring a React developer")?.kind).toBe("paid-project");
    }
    expect(opportunityCommercialHint.test("Please DM your portfolio.")).toBe(false);
  });
  it.each([
    ["Looking for a React developer for a paid dashboard project. Budget $500–$800.", "$500–$800", "React"],
    ["[HIRING] Python engineer. Contract is 2 weeks, $40/hr.", "$40/hr", "Python"],
    ["Need a Discord bot developer. Paying 300 USD for this build.", "300 USD", "Discord"],
    ["Seeking a C# developer. Compensation: €1,200.", "€1,200", "C#"],
    ["Build a React dashboard for our customer. Budget $1200.", "$1200", "React"],
    ["Paid bug bounty: $300 for a reproducible vulnerability report in our Python app.", "$300", "Python"],
    ["Looking for someone to work with me part time. Salary $2000 monthly.", "$2000", ""],
    ["Need a translator for paid English translation. $30 per page.", "$30", "Translation"],
    ["Looking for someone who can code me a Discord bot. Budget $200.", "$200", "Discord"],
  ])("recognizes an actual request and preserves payment wording: %s", (text, compensation, skill) => {
    const result = classifyOpportunity(text);
    expect(result?.kind).toBe("paid-project"); expect(result?.compensation).toBe(compensation); if (skill) expect(result?.skills).toContain(skill);
    expect(opportunityCandidate.test(text) && opportunityCommercialHint.test(text)).toBe(true);
  });
  it.each([
    "Looking for a developer partner to build a subscription-based SaaS product. Revenue share.",
    "Seeking a co-founder for a SaaS startup. Equity only, no upfront payment.",
    "Let's build a commercial product and generate recurring income together.",
    "Need a team for a revenue project. We will share the profits.",
  ])("recognizes commercial collaboration without inventing an upfront budget: %s", text => {
    expect(classifyOpportunity(text)?.kind).toBe("revenue-project");
    expect(opportunityCandidate.test(text) && opportunityCommercialHint.test(text)).toBe(true);
  });
  it.each([
    "Need a volunteer developer for an unpaid open source project.",
    "Looking for a Discord developer. Budget: $0, no payment.",
    "We are not hiring developers. Our budget is $500.",
    "The developer role is filled. The budget was $200.",
    "How do SaaS developers calculate revenue? Here is a tutorial.",
    "Need help debugging Python. This code used to work.",
    "Need help understanding my paid Python course example. No developer request here.",
    "Hiring a React developer. $0.",
    "FREE VIDEO EDITOR. Looking for clients. Paid 0$ or maybe buy me some coffee for 3$.",
    "For hire: I edit videos for free. My previous paid rate was $100.",
    "Hiring a full stack TypeScript developer",
    "Need a React developer. Budget $0.",
    "Looking for developers for my SaaS project.",
    "I need financial support $200000 for my family.",
    "Salary starts at ⏣ 25,000. You are now working as a developer.",
    "Need a React developer to make a paid course example work.",
    "Looking for a partner for guaranteed profits and risk-free income.",
    "Looking for a developer partner. Share your seed phrase to join our revenue project.",
  ])("rejects unsupported payment claims, free help, closed roles and generic earning pitches: %s", text => {
    expect(classifyOpportunity(text)).toBeNull();
  });
  it.each([
    "[FOR HIRE] React developer available for paid work. My rates start at $40/hr.",
    "Looking for clients. I am a Python developer and build bots for $250.",
    "Open to work. I am a developer. Flexible hourly or fixed-price depending on project scope. DM me your budget.",
    "I edit videos for clients. My rates are $80 per project.",
  ])("labels paid services separately from hiring: %s", text => {
    expect(classifyOpportunity(text)).toMatchObject({ kind: "paid-project", intent: "offering" });
  });
  it("reads rich embeds including budget fields", () => {
    const result = classifyOpportunity("", "", [{ title: "Hiring a designer", description: "Create a logo for our website.", fields: [{ name: "Budget", value: "$350" }] }]);
    expect(result).toMatchObject({ kind: "paid-project", intent: "hiring", compensation: "$350" });
    expect(result?.evidence.some(quote => quote.includes("$350"))).toBe(true);
  });
  it("does not use an old hiring title to classify a mention or link reply", () => {
    expect(classifyOpportunity("<@1026523966287913018> https://example.com", "Hiring Web Developers")).toBeNull();
    expect(classifyOpportunity("Please DM your portfolio.", "Hiring Web Developers $500")).toBeNull();
  });
  it("uses a forum title with its retained starter message and ignores markdown in the display title", () => {
    const result = classifyOpportunity("Budget $750. Please share your portfolio.", "**Looking for a Next.js developer**");
    expect(result?.kind).toBe("paid-project"); expect(result?.title).toBe("Looking for a Next.js developer"); expect(result?.skills).toContain("Next.js");
  });
  it("treats revenue share with no pay as a collaboration, not a paid contract", () => {
    const result = classifyOpportunity("Looking for a Python developer partner for our SaaS. No pay, revenue share only.");
    expect(result?.kind).toBe("revenue-project"); expect(result?.compensation).toBe("Revenue / profit share");
  });
});
