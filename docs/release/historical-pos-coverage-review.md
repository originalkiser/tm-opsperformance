# Historical POS coverage review packet

Separate from the deployment. This packet proposes no production writes.

| Evidence | Review disposition |
|---|---|
| Mesquite Nov 17, 23, 24 and Allen Nov 16, 22, 23 | Production has exact saved regular-transaction dates. Existing observations already establish covered site-days in the release. Leave count differences in reconciliation. |
| Plano Nov 12 | The saved regular row already establishes the day. Reconcile the count separately. |
| Plano Nov 17, 18, 23, 28, 29 | Historical batch ranges and a lack of Plano rows do not establish site-day completeness. Keep unverified pending location-specific source evidence. |
| Plano Dec 1–2 | The checksum-matched multi-site original omitted Plano. Ask for the Plano source or independently verified coverage. |
| Dunedin, Nov 28 | Original `Sales Commissions (2).xlsx` prints the date and store TCWBR and has zero signup units. SHA-256 `574ef4c3eeab43f8647e1c8fe6bd9f405e00839a8da2842b5ccca07ebe2a1fff`. Candidate for approved zero-unit receipt. Review the GSR count difference separately. |
| Cape Girardeau, Nov 28 | Original `Sales Commissions (1).xlsx` prints the date and store TCWBLO and has zero signup units. SHA-256 `4cc694aa2a63b6c14f77284165ac95a786537bc8d04a4c3902c93dccfacd50a5`. Candidate for approved zero-unit receipt. |
| December Micrologic gaps | No verified December commission originals were available. A December generation timestamp is insufficient evidence for December coverage. |

Before any later authorized backfill, capture the exact site, business date or printed commission period, workbook SHA-256, verified source count, evidence reference and reviewer. Use the existing batch ID where the DRB evidence can be matched to history. Dry-run against current receipts and observations to reject conflicting, duplicate or incomplete candidates. Verify old sales, credits, and transaction revisions before and after any approved receipt-only action. No extra DRB rows are proposed based on the currently available evidence.
