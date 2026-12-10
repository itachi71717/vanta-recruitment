// SMTP email verification — checks if an email address actually exists
// Works by connecting to the domain's mail server and asking if the address is valid
// No sending required — uses the SMTP RCPT TO handshake
// Note: Many servers disable VRFY but many still respond to RCPT TO probes

import * as dns from "dns/promises";
import * as net from "net";

export type VerifyResult = "valid" | "invalid" | "unknown" | "catch-all";

export async function verifyEmailSMTP(email: string, timeoutMs = 5000): Promise<VerifyResult> {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "invalid";

  try {
    // Step 1: Get MX records for the domain
    const mxRecords = await dns.resolveMx(domain).catch(() => null);
    if (!mxRecords || mxRecords.length === 0) {
      // No MX records — might use A record
      return "unknown";
    }

    // Sort by priority (lowest = highest priority)
    mxRecords.sort((a, b) => a.priority - b.priority);
    const mxHost = mxRecords[0].exchange;

    // Step 2: Connect to the mail server on port 25
    const result = await new Promise<VerifyResult>((resolve) => {
      const socket = new net.Socket();
      let stage = 0;
      let buffer = "";
      let resolved = false;

      const done = (r: VerifyResult) => {
        if (!resolved) {
          resolved = true;
          socket.destroy();
          resolve(r);
        }
      };

      const timer = setTimeout(() => done("unknown"), timeoutMs);

      socket.connect(25, mxHost, () => {});

      socket.on("data", (data) => {
        buffer += data.toString();
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const code = parseInt(line.slice(0, 3));

          if (stage === 0 && code === 220) {
            socket.write(`EHLO verify.vanta.io\r\n`);
            stage = 1;
          } else if (stage === 1 && (code === 250 || code === 220)) {
            if (!line.includes("-")) {
              socket.write(`MAIL FROM:<verify@vanta.io>\r\n`);
              stage = 2;
            }
          } else if (stage === 2 && code === 250) {
            socket.write(`RCPT TO:<${email}>\r\n`);
            stage = 3;
          } else if (stage === 3) {
            clearTimeout(timer);
            if (code === 250 || code === 251) {
              done("valid");
            } else if (code === 550 || code === 551 || code === 553 || code === 554) {
              done("invalid");
            } else if (code === 252 || code === 450 || code === 451 || code === 452) {
              done("unknown");
            } else {
              done("unknown");
            }
          } else if (code >= 500) {
            clearTimeout(timer);
            done("unknown");
          }
        }
      });

      socket.on("error", () => { clearTimeout(timer); done("unknown"); });
      socket.on("close", () => { clearTimeout(timer); if (!resolved) done("unknown"); });
    });

    return result;
  } catch {
    return "unknown";
  }
}

// Verify a list of guessed emails and return the first valid one
export async function findValidEmail(guessedEmails: string[], timeoutMs = 4000): Promise<{ email: string; status: VerifyResult } | null> {
  for (const email of guessedEmails) {
    const result = await verifyEmailSMTP(email, timeoutMs);
    if (result === "valid" || result === "catch-all") {
      return { email, status: result };
    }
    // Small delay between checks to avoid rate limiting
    await new Promise(r => setTimeout(r, 300));
  }
  return null;
}

// Batch verify — returns results for all emails
export async function batchVerify(emails: string[]): Promise<Array<{ email: string; status: VerifyResult }>> {
  const results = [];
  for (const email of emails) {
    const status = await verifyEmailSMTP(email, 4000);
    results.push({ email, status });
    await new Promise(r => setTimeout(r, 200));
  }
  return results;
}
