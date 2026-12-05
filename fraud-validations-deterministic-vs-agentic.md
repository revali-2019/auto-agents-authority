# Fraud Transaction Validations: Deterministic Code vs. Agentic

Research notes compiled on 2026-12-05. Claims link to their sources inline. The full source list, with what each source supports and how it was read, is in section 8.

## 1. Summary

The validations used to decide whether a transaction is fraudulent fall into two buckets:

- **Deterministic code (D1-D6).** Checks with a fixed schema and a verifiable answer: cryptographic checks, data consistency, list lookups, limits and velocity, and regulatory rules. D6, learned ML scoring, is the borderline case.
- **Agentic (A1-A8).** Open-ended work where the evidence needed is unstructured or not known in advance: alert triage, case and network investigation, narrative drafting, context reading, conversational verification, intervention selection, intent checks for agent-initiated payments, and offline rule work.

Three points frame the rest of the document:

1. **D6 (learned ML scoring) is the borderline case.** It sits on the deterministic side because, at inference time, it is a fixed, versioned function. It is governed differently from rules, though. The US model risk guidance [SR 26-2](https://www.federalreserve.gov/supervisionreg/srletters/SR2602a1.pdf) excludes deterministic rule-based processes from its definition of 'model', applies its principles to statistical models and non-generative, non-agentic AI, and puts generative and agentic AI outside its scope. That makes three validation regimes. To use three buckets, split D6 out; nothing else changes.
2. **Agents propose; code or people decide.** This is a design recommendation. Vendors describe different levels of agent autonomy (section 6).
3. **Documented vs. designed.** What vendors document for agents in production is mostly alert and case queues, usually with a human decision. Real-time, in-session agentic validation (A4-A6) is a design proposal from earlier work, not a documented practice in the sources found.

## 2. Terms and evidence labels

- **Hot path:** the decision inside the payment authorization, roughly 100 ms. Deterministic checks and ML scoring only; no LLM. (Design assumption.)
- **Warm path:** an agent runs for a few seconds, triggered by an event such as adding a new payee, not by the Pay tap. (Design.)
- **Cold path:** work after the event, taking minutes to days: investigation, narratives, and delayed labels for retraining.
- **Policy gate:** a server-side deterministic service that decides which actions an agent's proposal may result in (caps, allowed intervention levels). Decline, SAR filing and rule changes are not exposed to the agent. (Design.)
- **Evidence labels for agentic families:** *Vendor-described* (found in vendor or secondary publications), *Design (ours)* (proposed in earlier work, no deployment found), *Hybrid*, *Partial*.

Abbreviations: APP = authorized push payment fraud (the genuine customer is manipulated into sending a payment); AVS = address verification service; CVC = card verification code; ARQC = authorization request cryptogram; PAN = card number; BIN = bank identification number; KYC/CDD = know your customer / customer due diligence; PEP = politically exposed person; SAR = suspicious activity report; SCA = strong customer authentication; ETV = exemption threshold value.

## 3. Decision criteria

1. **Answer verifiable with a fixed schema** (checksum, signature, list membership, threshold): deterministic.
2. **Decision inside the authorization (about 100 ms):** deterministic or ML. An LLM does not fit. (Design assumption.)
3. **Same result every time, and traceable:** deterministic.
4. **Open or unstructured evidence, or not known up front what to consult:** agentic.
5. **Costly or irreversible error:** the agent proposes; a deterministic policy or a person decides. (Recommendation; the market is not unanimous, see section 6.)

## 4. Deterministic validations (D1-D6)

| ID | Family | What it validates |
|---|---|---|
| D1 | Integrity and cryptography | The message, credential or environment is authentic |
| D2 | Data consistency | The data agrees with itself |
| D3 | Lists | Membership in a list |
| D4 | Limits, velocity and policy | Counters, thresholds and decision tables |
| D5 | Regulatory | Rules written in a regulation or a scheme's rules |
| D6 | Learned scoring (borderline) | How anomalous this looks against learned patterns |

### D1. Integrity and cryptography

- **EMV ARQC.** The chip card generates the ARQC from card, terminal and transaction data. On the backend, the same inputs are used to re-create the cryptogram, which is compared with the value received, much like a MAC. Source: [AWS Payment Cryptography, verify an ARQC](https://docs.aws.amazon.com/payment-cryptography/latest/userguide/use-cases-issuers.generalfunctions.arqc.html).
- **Play Integrity verdicts (Android).** `accountDetails` (installed or paid for through Google Play), `appIntegrity` (unmodified binary), `deviceIntegrity` (genuine certified device; `MEETS_STRONG_INTEGRITY` shows recent security updates on Android 13 and higher) and `appAccessRiskVerdict` (apps running that could capture the screen, draw overlays or control the device, for example by misusing accessibility). The verdict comes back encrypted and your server verifies it. Google advises requesting the access-risk verdict as close as possible to the action you are protecting, and challenging risky traffic on sensitive features. Sources: [Play Integrity overview](https://developer.android.com/google/play/integrity/overview), [Play Console help](https://support.google.com/googleplay/android-developer/answer/11395166?hl=en).
- **Passkey signatures** to approve sensitive actions. Source: [FIDO Alliance, Authenticate 2026 day 3](https://fidoalliance.org/authenticate-2026-day-3-trusting-the-transaction-in-the-agentic-economy/).

### D2. Data consistency

- **CVC and AVS results.** Stripe exposes five values: `pass`, `fail`, `unavailable`, `unchecked` and `not_provided`. These are post-authorization attributes: the card issuer does the comparison during authorization and the rule consumes the result. Rules that use them run after rules that do not, and a blocked charge can leave a temporary authorization on the customer's statement for a few days. Requiring a strict `pass` can be too restrictive, for example because wallets usually do not supply a CVC. Source: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference).
- **Country and email checks.** Rule attributes such as card country, IP country and email domain can be compared with values or matched against lists. Source: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference).
- **Adyen consistency rules** cover AVS mismatches and CVC mismatches. Source: [Adyen, risk management for point of sale](https://docs.adyen.com/point-of-sale/risk-management-pos).

### D3. Lists

- **Adyen default risk lists** (block or allow): card number (PAN), BIN, bank account (IBAN, or account and routing number in the US and Canada), shopper address, email, email domain, IP address, name, shopper reference, social security number, PayPal payer ID and phone number. Source: [Adyen risk lists](https://docs.adyen.com/risk-management/configure-your-risk-profile/risk-lists).
- **Global referral list (Adyen).** Card and bank account numbers that the card schemes report as stolen or fraudulent. Transactions that match are blocked before authorization. Source: [Adyen risk lists](https://docs.adyen.com/risk-management/configure-your-risk-profile/risk-lists).
- **Stripe lists** are referenced in rules with an `@` alias, for example a list of card countries to block. Source: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference).
- **Sanctions screening** is deterministic matching with a threshold chosen by policy; see section 6.

### D4. Limits, velocity and policy

- **Velocity counters.** Stripe attributes exist at hourly, daily, weekly, yearly and all-time intervals; a common use is reducing card testing and enumeration attacks. Adyen has standard velocity rules based on the number of transactions a shopper attempts in a given time. Sources: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference), [Adyen, risk management for point of sale](https://docs.adyen.com/point-of-sale/risk-management-pos).
- **Thresholds and flags.** Amount thresholds in a chosen currency (Stripe converts payments automatically) and a 'new card on customer' flag. Source: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference).
- **Additive risk score with a hard cutoff (Adyen).** Based on the risk settings, every transaction receives a risk score from 0 to 100; at 100 it is declined. Source: [Adyen, risk management for point of sale](https://docs.adyen.com/point-of-sale/risk-management-pos).
- **Response matrix by step and session signals.** A vendor proposes a decision table. Source: [Protectt.ai](https://protectt.ai/blog/screen-sharing-fraud-prevention-banking-apps) (vendor).

| Signals | Login | Add a payee | Transfer funds |
|---|---|---|---|
| Casting or mirroring, no call | Allow; hide PIN entry | Allow | Allow; hide OTP and card fields |
| Screen sharing, no call | Mask entry and warn | Re-authenticate | Re-authenticate above a set limit |
| Screen sharing plus a call from an unknown number | Warn with a pause | Block, then a cooling-off period | Block and call back on a known number |
| Remote control app running | Block until it is closed | Block | Block |

### D5. Regulatory

- **PSD2 RTS, Article 18 (EU).** Worked example below.
- **Confirmation of Payee (UK).** The rule acts on the outcome: match, close match, no match or unavailable. From an earlier research round; not re-verified on 2026-12-05.
- **Payment delay (UK).** Up to four business days when there are reasonable grounds to suspect fraud; the customer must be informed, and the grounds, duration and outcome are recorded. Source: [Grant Thornton](https://www.grantthornton.co.uk/insights/final-guidance-on-delayed-payments-to-prevent-app-fraud/) (earlier round).

### D6. Learned scoring (borderline)

- Typical forms: gradient-boosted trees, neural networks, graph scores, anomaly detection and behavioral-biometrics scores (general knowledge, not tied to one source). At inference time these are fixed, versioned functions; they are validated as models, not as rules.
- **Adyen** describes models that can detect recent fraud on a shopper's email address or recognize a good shopper from a recent in-person payment on the card. Source: [Adyen, risk management](https://docs.adyen.com/risk-management).
- **Mastercard** is testing a probability score that a transaction was initiated by an AI agent, to be strengthened over time with behavior, merchant risk, transaction pattern, credential risk and consumer propensity signals. Source: [Mastercard](https://www.mastercard.com/us/en/news-and-trends/press/2026/september/new-trust-and-intelligence-services.html).
- **PSD2 RTS Article 18(3)** requires combining its risk factors into a risk score for each transaction; it does not prescribe ML. Source: [EUR-Lex](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32018R0389).
- **Governance.** Under SR 26-2, statistical models and non-generative AI fall within the model risk principles. Source: [Federal Reserve, SR 26-2 guidance](https://www.federalreserve.gov/supervisionreg/srletters/SR2602a1.pdf).

### Worked example: PSD2 RTS Article 18 (D5 in full)

To skip strong customer authentication on a low-risk remote payment, Article 18(2) requires all three conditions at once:

1. The payment service provider's fraud rate for that type of transaction is at or below the reference rate in the Annex.
2. The amount does not exceed the exemption threshold value (ETV).
3. Real-time risk analysis has not identified any of six factors: abnormal spending or behavioral pattern of the payer; unusual information about the payer's device or software access; malware infection in any session of the authentication procedure; a known fraud scenario; abnormal location of the payer; high-risk location of the payee.

Reference fraud rates from the Annex:

| ETV | Remote card-based payments | Remote credit transfers |
|---|---|---|
| EUR 500 | 0.01% | 0.005% |
| EUR 250 | 0.06% | 0.01% |
| EUR 100 | 0.13% | 0.015% |

- **Article 19:** the fraud rate is the total value of unauthorized or fraudulent remote transactions (recovered or not) divided by the total value of all remote transactions of that type, on a rolling quarterly (90-day) basis. The methodology and the figures must be documented and made available to the authorities, and the calculation is assessed by audit review.
- **Article 20:** if the fraud rate exceeds the reference rate for two consecutive quarters in a threshold range, the provider must immediately stop using the exemption in that range. It may resume only after one quarter at or below the reference rate, with notification and evidence.
- **Article 18(3):** at a minimum, the provider considers previous spending patterns, transaction history, the location of payer and payee (where the provider supplies the device or software), and abnormal payment patterns against history, and combines them into a risk score per transaction.

Conditions 1 and 2 are plain code. Condition 3 is implemented with D1-D4 and D6. Source: [EUR-Lex, Commission Delegated Regulation (EU) 2018/389](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32018R0389).

### Classic checks not verified in this round

Included for completeness, from general knowledge and without a source from this research: 3-D Secure authentication value verification (D1); impossible travel (D4); structuring detection by thresholds (D4).

## 5. Agentic validations (A1-A8)

| ID | Family | What the agent does | Evidence | Who decides |
|---|---|---|---|---|
| A1 | Alert triage | Checks the alert against open cases and prior alerts for the same customer or counterparty, proposes links, and separates false positives from real risk | Vendor-described (Unit21, Moring, FIS) | A person accepts or rejects. Some vendors describe automated dispositions (section 6) |
| A2 | Case, entity and network investigation | Gathers transaction history, KYC records, screening results, adverse media, online research and related accounts; maps flows between entities | Vendor-described | A person |
| A3 | Narratives and drafts | Writes the case narrative, with the source and retrieval time of each fact; a SAR draft is marked as a draft | Vendor-described | A person edits and approves |
| A4 | In-session context reading (APP) | Combines weak signals with free text (payee name, payment reference) to estimate whether the customer is being manipulated and which scam typology fits | Design (ours); no deployments found | A deterministic policy selects the friction |
| A5 | Conversational verification | Adaptive questions to the customer inside the flow | Design (ours); in the sources, agents do not contact the customer | Approved templates plus the policy gate; a person makes any call |
| A6 | Intervention selection | Proposes a level on the friction ladder (warning, questions, hold, call) | Design (ours) | Deterministic policy gate with caps |
| A7 | Intent in AI-agent payments | Is the purchase within what the user asked for? | Hybrid: the documented parts are mandate and agent-identity verification plus a score; using an LLM for ambiguous purchases is design | Signed mandate and limits (deterministic); the agent only for ambiguous cases |
| A8 | Offline rule work | Proposes rules and features, analyzes false positives | Partial (Unit21 lists 'AI Rule Recommendations' among its products) | The risk team |

### What the sources say

**A1-A3 (alert triage, investigation, narratives)**

- **Unit21.** Agents handle level-1 triage on alerts by running validated tasks: Event Analysis, Online Research, Adverse Media, Network Analysis and Prior Activity. The same tasks now run on cases, and the agent produces one narrative across all attached alerts. The blog says the agents gather and synthesize evidence and do not take actions, close cases or file anything, while the company's boilerplate says its agents execute investigations end to end, including filing reports. Source: [Unit21 blog, 2026-06-18](https://www.unit21.ai/blog/ai-agents-for-case-investigations-what-changes-and-what-stays-the-same).
- **Moring.** The agent checks an alert against open cases and prior alerts and proposes links (the investigator accepts or rejects). It assembles evidence: transaction history, KYC/CDD records, sanctions and PEP screening results including cleared hits and their recorded reasons, prior alerts, and related accounts and counterparties. It drafts a narrative marked as a draft. In this design, 'file SAR' and 'close alert' are not actions the agent has; the agent does not contact the customer or act on accounts; and every source read, link proposed, draft and refused action is recorded. Source: [Moring, 2026-10-19](https://www.moring.ai/blogs/aml-investigation-ai-agents/).
- **Symphony AI.** Agents can pull KYC and CDD data, prior screening events and counterparty reviews, and assess fraud typologies before an investigator opens the case. At level 2 they run transaction analysis (structuring, high-risk jurisdictions), map fund flows across entities and visualize network relationships. The investigator reviews, refines and approves. Source: [Symphony AI](https://www.symphonyai.com/resources/how-ai-agents-reduce-aml-investigation-time).
- **Blits.** Describes AI fraud alert triage as an analyst's first pass that works a queue behind the scenes, without contacting the customer. It reports that FIS announced in May 2026 a Financial Crimes AI Agent built with Anthropic to assemble evidence across core systems for AML alert and case investigations and to support SAR narratives (BMO and Amalgamated Bank are developing with it; general availability is planned for the second half of 2026). It also cites Nexo using Unit21 agents for alert narratives and dispositions, with 57% automation of alert reviews (a vendor-reported figure). In its human-in-the-loop pattern, the money laundering reporting officer approves the auto-closure policy and receives sampling results. Source: [Blits](https://www.blits.ai/ai-use-cases/aml-alert-triage).
- **Traversaal** (secondary analysis) describes the same FIS agent as one that closes the case or escalates for SAR filing with no human prompt between steps. Source: [Traversaal](https://traversaal.ai/blog/agentic-ai-aml-compliance-fis-anthropic-financial-crimes-agent-banking-investigations).

**A4-A6 (in-session)**

- No source found describes LLM agents deciding in the payment path or talking to customers in production. These families come from earlier design work (hot, warm and cold paths, and a policy gate). Moring and Blits describe agents that do not contact the customer.

**A7 (AI-agent payments)**

- **Mastercard.** The Agent Pay Trust Framework brings together identity, intent, controls, execution and intelligence. The new services include the probability score that a transaction was initiated by an AI agent (testing in the US), Know Your Agent work with Skyfire, and web and payment network signals with Cloudflare. Source: [Mastercard, September 2026](https://www.mastercard.com/us/en/news-and-trends/press/2026/september/new-trust-and-intelligence-services.html).
- **FIDO Alliance** (Authenticate 2026, day 3). A merchant or bank currently has no reliable way to trace an agent's action back to the person who authorized it. The proposed building blocks are verifiable user instructions, agentic authorization without exposing credentials, and trusted delegation within limits the user sets. Its example has an out-of-budget purchase fall outside the agent's authority, so the agent asks the user, who approves with a passkey. A session on Mastercard's 'Verifiable Intent' was held, but its details were not read. Source: [FIDO Alliance](https://fidoalliance.org/authenticate-2026-day-3-trusting-the-transaction-in-the-agentic-economy/).
- The verifiable parts (signed authorization, limits, agent identity, a score) are deterministic or ML. An LLM interpreting an ambiguous purchase against the user's request is a design idea, not something found documented.

**A8 (offline)**

- Unit21's author bio lists 'AI Rule Recommendations' among its products; the details were not verified. Source: [Unit21 blog](https://www.unit21.ai/blog/ai-agents-for-case-investigations-what-changes-and-what-stays-the-same).

### Agents use deterministic validations as tools

In every agentic family, the agent calls the validations in section 4 as tools (lists, velocity counters, device attestation, screening results) and does not replace them. A deterministic policy gate wraps the agent: it limits which actions a proposal can trigger.

### Mapping to the hot, warm and cold paths

- Hot path: D1-D6.
- Warm path: A4-A6, triggered by events such as adding a new payee.
- Cold path: A1-A3 and A8.
- A7 splits: cryptographic and score checks in the hot path, interpretation in the warm path.

## 6. Boundary cases and gotchas

**Sanctions screening: deterministic match, human decision.** OFAC's Sanctions List Search tool applies fuzzy logic only to the name field. It first looks for candidates by the first letter of the search terms and at least 50% similarity by edit distance, compares the full name string with Jaro-Winkler, and compares each name part with Jaro-Winkler and Soundex. The score runs from 0 to 100, and 100 (the default) means an exact match. OFAC does not recommend a specific threshold score, because each search has its own facts, so the threshold is an institution's policy choice. This is OFAC's own search tool; commercial screening engines may differ. An agent can help after the match, on potential matches, by gathering data that helps disambiguate (Moring's evidence list includes screening results with the reasons recorded for cleared hits). Deciding whether it is a true match stays with a person. Sources: [OFAC, FAQs 246-252](https://ofac.treasury.gov/faqs/topic/1636), [Moring](https://www.moring.ai/blogs/aml-investigation-ai-agents/).

**Score, then rules, then review.** In Stripe and Adyen, deterministic rules act on attributes and scores. Stripe's actions are block, allow, review and request 3-D Secure; Adyen's evaluation ends in block, allow or review. The review queue is where an agent enters. Sources: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference), [Adyen, risk management](https://docs.adyen.com/risk-management).

**Session signals are deterministic but never conclusive.** Detection options and their blind spots, according to [Protectt.ai](https://protectt.ai/blog/screen-sharing-fraud-prevention-banking-apps):

- Play Integrity app-access risk: apps able to capture the screen, control the device or draw overlays. It leaves out Google-verified accessibility tools and is empty if not evaluated. It is opt-in in the Play Console ([Moatgator](https://www.moatgator.com/blog/play-integrity-in-practice)).
- Android 15+ screen-recording callback: covers your own activities only.
- Active call: detectable on Android and iOS; internet calls such as WhatsApp are harder to see.
- Enabled accessibility services: screen readers use the same API, so accessibility alone is not a sign of remote control.
- iOS capture state (iOS 17+, `isCaptured` since iOS 11): the screen is being recorded or mirrored, but not which app is capturing.

Combining signals in a matrix is D4. Interpreting what the matrix does not cover is A4.

**Vendors differ on how much autonomy an agent has.**

- The Unit21 blog on case investigations says its agents do not take actions, close cases or file anything. Its corporate description says its agents execute investigations end to end, including filing reports. A customer case cited by Blits describes agents automating alert narratives and dispositions (57% automation of alert reviews, vendor-reported).
- One secondary source describes the FIS agent as closing or escalating cases without a human prompt between steps; another describes it as supporting narratives.
- Recommendation: closing, declining and reporting are actions governed by policy, not capabilities of the model.

**Missing data makes deterministic rules fail silently (Stripe).** Comparing a missing attribute with a value returns false, even with `!=` or `NOT`. A rule such as 'review if the email domain is not X' does not fire when there is no email, unless the rule uses `is_missing` explicitly. Boolean attributes are false rather than missing when a transaction lacks them. Source: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference).

**Deterministic is not the same as exact.** Stripe computes velocity counters in buckets, so an hourly attribute can span up to 3,900 seconds (5-minute buckets) and a daily one up to 90,000 seconds (1-hour buckets). Some customer-level attributes update at most every 72 hours. When building your own counters, fix the window and the freshness of each one explicitly. Source: [Stripe Radar rules reference](https://docs.stripe.com/radar/rules/reference).

**Three governance regimes (SR 26-2).** The guidance defines 'model' as a complex quantitative method that applies statistical, economic or financial theories; it excludes simple arithmetic and deterministic rule-based processes. Its principles apply to traditional statistical and quantitative models and to non-generative, non-agentic AI. Generative and agentic AI are out of scope, but the bank's own risk management and governance practices should still determine the controls for them. The guidance is not enforceable and is expected to be most relevant to banking organizations with over USD 30 billion in total assets. It supersedes SR 11-7 and SR 21-8. Sources: [SR 26-2 letter](https://www.federalreserve.gov/supervisionreg/srletters/SR2602.htm), [guidance (PDF)](https://www.federalreserve.gov/supervisionreg/srletters/SR2602a1.pdf).

## 7. What could not be verified

- No source found describes LLM agents deciding in the payment path or talking to customers in production. What vendors document is alert and case queues with human decisions. A4-A6 are design from earlier work.
- Colombian regulation (SFC, SARLAFT) was not covered. SR 26-2 is US guidance and is non-binding.
- Confirmation of Payee and the UK payment-delay rule come from an earlier research round and were not re-verified on 2026-12-05.
- For Mastercard and FIDO, only high-level descriptions were read; the details of Mastercard's 'Verifiable Intent' and of FIDO's mandates were not.
- Protectt.ai is a vendor. The Play Integrity capabilities were checked against Google's documentation; the iOS capabilities were not checked against Apple's.
- Vendor-reported figures (for example 57% automation of alert reviews) were not independently verified.
- Read from search excerpts rather than full pages: Adyen, the OFAC FAQs, AWS, the Google Play Integrity pages, Symphony AI, Blits, Traversaal and Moatgator.
- The classic checks listed in section 4 as not verified (3-D Secure authentication value, impossible travel, structuring detection).

## 8. Sources

### Regulation and regulators

- [Commission Delegated Regulation (EU) 2018/389 (PSD2 RTS), EUR-Lex](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32018R0389). Primary source; page fetched. Supports: Articles 18-20 and the Annex (section 4).
- [Federal Reserve, SR 26-2: Revised Guidance on Model Risk Management](https://www.federalreserve.gov/supervisionreg/srletters/SR2602.htm), with the [attached guidance (PDF)](https://www.federalreserve.gov/supervisionreg/srletters/SR2602a1.pdf). Primary source; fetched. Supports: scope, definition of 'model', generative and agentic AI out of scope.
- [OFAC, How to Search OFAC's Sanctions Lists (FAQs 246-252)](https://ofac.treasury.gov/faqs/topic/1636). Primary source; search excerpt only. Supports: fuzzy name matching, scoring, no recommended threshold.
- [Grant Thornton, final guidance on delayed payments to prevent APP fraud](https://www.grantthornton.co.uk/insights/final-guidance-on-delayed-payments-to-prevent-app-fraud/). Earlier research round. Supports: the UK payment-delay rule.

### Platform and technical documentation

- [Stripe Radar, rules reference](https://docs.stripe.com/radar/rules/reference). Page fetched. Supports: actions, attributes, lists, velocity, missing-attribute behavior, AVS and CVC values.
- Adyen: [risk management](https://docs.adyen.com/risk-management), [risk lists](https://docs.adyen.com/risk-management/configure-your-risk-profile/risk-lists) and [risk management for point of sale](https://docs.adyen.com/point-of-sale/risk-management-pos). Search excerpts only. Supports: block, allow and review decisions, default lists, the global referral list, consistency and velocity rules, the 0-100 risk score.
- [AWS Payment Cryptography, verify an EMV ARQC](https://docs.aws.amazon.com/payment-cryptography/latest/userguide/use-cases-issuers.generalfunctions.arqc.html). Search excerpt only. Supports: ARQC validation.
- Google Play Integrity: [API overview](https://developer.android.com/google/play/integrity/overview) and [Play Console help](https://support.google.com/googleplay/android-developer/answer/11395166?hl=en). Search excerpts only. Supports: verdicts, request timing, app access risk.

### Industry bodies and vendors (vendor perspective)

- [Mastercard, new trust and intelligence services for agentic commerce (September 2026)](https://www.mastercard.com/us/en/news-and-trends/press/2026/september/new-trust-and-intelligence-services.html). Page fetched. Supports: agent probability score, Agent Pay Trust Framework, Know Your Agent with Skyfire, Cloudflare signals.
- [FIDO Alliance, Authenticate 2026 day 3: trusting the transaction in the agentic economy](https://fidoalliance.org/authenticate-2026-day-3-trusting-the-transaction-in-the-agentic-economy/). Page fetched. Supports: the trust gap, verifiable user instructions, passkey approval.
- [Unit21, AI agents for case investigations](https://www.unit21.ai/blog/ai-agents-for-case-investigations-what-changes-and-what-stays-the-same) (2026-06-18). Page fetched. Vendor.
- [Moring, AML investigation AI agents](https://www.moring.ai/blogs/aml-investigation-ai-agents/) (2026-10-19). Page fetched. Vendor.
- [Symphony AI, how AI agents reduce AML investigation time](https://www.symphonyai.com/resources/how-ai-agents-reduce-aml-investigation-time). Search excerpt only. Vendor.
- [Protectt.ai, screen sharing fraud prevention in banking apps](https://protectt.ai/blog/screen-sharing-fraud-prevention-banking-apps). Page fetched; relevant sections read. Vendor.

### Secondary sources (lower reliability)

- [Blits, AI for AML transaction monitoring alert triage](https://www.blits.ai/ai-use-cases/aml-alert-triage). Search excerpt only.
- [Traversaal, Agentic AI for AML compliance: the FIS and Anthropic Financial Crimes Agent](https://traversaal.ai/blog/agentic-ai-aml-compliance-fis-anthropic-financial-crimes-agent-banking-investigations). Search excerpt only.
- [Moatgator, Play Integrity in practice](https://www.moatgator.com/blog/play-integrity-in-practice). Search excerpt only. Supports only the statement that the app access risk verdict is opt-in.
