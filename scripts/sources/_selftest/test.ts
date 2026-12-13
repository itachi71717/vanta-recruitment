import { pickContacts, findWhatsApp, judgeEmail, isTargetRole, normalizePhone, saveLead, prisma, printStats, RUN_START } from "../../lib/leads";
const post = `<div><p>We're hiring a Remote Appointment Setter for our US solar company.</p>
<p>To apply, send your CV to <a href="mailto:Hiring@SunCo.com">Hiring@SunCo.com</a> or WhatsApp +1 (512) 555-0143.</p>
<p>Questions? jane.doe.smith@sunco.com. Privacy: privacy@sunco.com. noreply@sunco.com</p>
<a href="https://wa.me/27821234567">Chat</a> <span class="__cf_email__" data-cfemail="2e464f5c474b4c4b4c6e5d4b4b4d004d4143">[email&#160;protected]</span>
Call 0412 345 678 for details. Ref 7777777777. ID 10847214790.</div>`;
console.log(JSON.stringify(pickContacts(post, { fromJobPost: true, countryHint: "US" }), null, 1));
console.log("gmail in apply ctx:", judgeEmail("bob.owner@gmail.com", { fromJobPost: true, context: "please email your resume to bob.owner@gmail.com" }));
console.log("info@ on company page:", judgeEmail("info@acme.com", { fromJobPost: false, context: "Contact us info@acme.com" }));
console.log("careers@ company page:", judgeEmail("careers@acme.com", { fromJobPost: false, context: "" }));
console.log("accommodations:", judgeEmail("accommodations@upside.com", { fromJobPost: true, context: "apply" }));
console.log("hristo (not hr):", judgeEmail("hristo@acme.com", { fromJobPost: false, context: "" }));
console.log("WA text ZA:", JSON.stringify(findWhatsApp("Apply now! WhatsApp 082 123 4567 with your CV", "ZA")));
console.log("junk nums:", normalizePhone("7777777777"), normalizePhone("10847214790"), normalizePhone("0000149012"), normalizePhone("+1-866-329-4466"));
console.log("roles:", isTargetRole("Remote Cold Caller"), isTargetRole("Senior Backend Engineer"), isTargetRole("Virtual Assistant", "you will be cold calling homeowners"), isTargetRole("Salesforce Developer"));
(async () => {
  const r = await saveLead({ company: "__selftest co__", country: "US", email: "careers@selftest-example-xyz.com", jobTitle: "SDR", jobUrl: "https://example.org/job/1", evidence: "send cv to careers@selftest-example-xyz.com", source: "selftest" });
  console.log("save:", r);
  const r2 = await saveLead({ company: "__selftest co__", country: "US", email: "careers@selftest-example-xyz.com", jobTitle: "SDR", jobUrl: "https://example.org/job/1", evidence: "x", source: "selftest" });
  console.log("save again:", r2);
  const c = await prisma.company.findFirst({ where: { name: "__selftest co__" }, include: { jobs: true } });
  console.log("row:", c?.email, c?.tags, "jobs:", c?.jobs.length, "createdAfterRunStart:", c && c.createdAt >= RUN_START);
  printStats("selftest");
  await prisma.$disconnect();
})();
