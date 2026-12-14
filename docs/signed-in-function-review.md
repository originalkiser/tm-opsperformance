# Signed-in database function review

December 14, 2026 · TM Ops

The review covered the 66 public SECURITY DEFINER functions callable by the authenticated database role. The elevated execution warning is expected for these interfaces. Database grants identify who can call a function. The function and its delegated checks determine which operations and records the caller can use.

## Findings

Five role and assignment helpers needed the shared active-account rule. Retain the distinction between home site, extra assignment and administrative management rights. Keep the existing function signatures and grants. The shared rule checks the current profile, deletion and anonymous-session state. No login or provider changes are included.

For the other 61 functions, retain the existing execution grants. One boolean is shared with the QR workflow. An authenticated user must still satisfy the applicable checks below. The PM availability flag only reports whether a facilities recipient exists.

## Function register

Each row records the access decision for the named interfaces. The review compared live grants, direct checks, referenced helpers and migration sources. The isolated role suites cover representative operations. No production import, mutation, evidence upload, notification or password reset was used to test these functions.

| Interface | Access decision |
|---|---|
| get_user_role, current_user_role | Return the current role for active accounts only. |
| user_manages_location | Check active status plus home or extra assignment. |
| user_can_edit_location | Active Admin, home or extra assignment. |
| user_can_manage_location | Active Admin or extra assignment. |
| can_maintain_employee_roster, can_propose_employee_mapping | Check active role and authorized site before roster work. |
| change_employee_name_mapping | Use the proposal gate and restrict approval and correction operations by role. |
| approved_employee_name_mappings | Active Admin or Store reporting uses approved and locked mappings. |
| employee_consolidated_roster, employee_identity_consolidation | Keep the active profile, site and operation checks for roster and identity work. |
| pos_membership_aliases | Site mapping access with role-specific fields and mutation checks. |
| dashboard_dvt, site_performance_dvt | Both delegate to the official metric reader with different report modes. |
| dashboard_drb_gsr_performance, dashboard_membership_snapshots, dashboard_mtd_performance | Active reporting access to selected company performance measures. |
| report_daily_pos_metrics, report_daily_pos_revenue | Preserve role and site filtering and the separate company-count projection. |
| site_performance_goals | Active Store projection for reporting locations with budget tracking. |
| site_performance_company_layout | Active reporting read, Super Admin changes only. |
| customer_review_history | Active reader with report filters and location scope. |
| online_cancellation_access, online_cancellation_import | Scoped read capability, global administrator import. |
| import_monthly_budget | Active administrator import. |
| approve_weekly_labor_cap, save_weekly_labor_plan, weekly_labor_planner | Apply labor site role and separate approval from planning. |
| save_checklist | Use the checklist action handler, including the assigned actor and QR rules. |
| checklist_occurrence_status | Active role and allowed site status projection. |
| attach_checklist_evidence | Upload check delegates to submission access and assignment. |
| begin_discard_checklist, finish_discard_checklist | Submission access, ownership or admin check, and revision validation. |
| manage_resource, manage_resource_catalog | Resource role gate distinguishes published reads from administration. |
| attach_official_dvt_reviews, official_dvt_review_details | Preserve Super Admin review controls. |
| maintenance_board, maintenance_save | Facilities authorization or Super Admin. |
| pm_service_enabled | Boolean availability only. Keep guest QR use. |
| revenue_impact | Active authorized reporting role, facilities access or assigned scope. |
| pos_daily_commit | Workbook commit delegates to the import admin check. |
| pos_daily_history, pos_daily_report | Import admin check for full records. |
| pos_import_center_coverage_report | Calls the checked import center report first. |
| pos_import_center_confirm_mla_zero, pos_import_center_report, pos_import_center_save, pos_import_center_save_drb, pos_import_center_seen | Preserve reconciliation and import administrator gates. |
| pos_import_center_set_closure, pos_membership_set_product_tier | Import administrator changes. |
| drb_sold_eligibility_review, pos_membership_commissions, pos_membership_import, pos_membership_product_tiers | Reconciliation authorization before source and commission work. |
| pos_membership_report, pos_mtd_report | Preserve active role and site checks for reporting and history. |
| pos_mtd_confirm, pos_mtd_save, pos_mtd_seen | Import administrator checkpoint workflow. |
| pos_reprocess_approve, pos_reprocess_prepare, pos_reprocess_rollback, pos_reprocess_status, pos_reprocess_workbook | Import administrator gate for reprocessing and history. |

## Release checks

Compare both role results and all three location predicates against the approved assignment model for every active user and location. Expect null roles and no site authorization for inactive or deleted accounts. Recheck anonymous grants. Do not publish identities or per-user results.

The isolated active-role-helpers SQL suite exercises a home site, an extra site and an unrelated site for Admin, Store, inactive, deleted, missing and anonymous profiles. The broader suites check role boundaries and preservation of historical data. Historical checklist tests use the baseline in the later photo migration and verify the transition to the current wording. The original budget seed predates the seven cash reconciliation labels.

Repeat this register review when new elevated functions appear or their authorization logic changes. The review does not certify every runtime branch.
