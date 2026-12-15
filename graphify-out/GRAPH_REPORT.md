# Graph Report - AgriLeave  (2026-12-15)

## Corpus Check
- 98 files · ~219,068 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 3 file(s) not represented in the graph (top: .example 1, (none) 1, .css 1)

## Summary
- 1291 nodes · 2727 edges · 85 communities (58 shown, 27 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 50 edges (avg confidence: 0.94)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `6f5f83eb`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Code.js
- HR Dashboard View (#hrDashboardPage)
- System Architecture & GAS Engine
- Apply for Leave Portal View
- navigateToPage Navigation Controller
- fromEngineResult
- BlackoutPeriodManager
- leave-engine.ts
- SystemAdminView.svelte
- Gazetted Holiday Modal (#gazettedHolidayModal)
- Handover Requests Modal (#handoverRequestsModal)
- System Administration View (#systemAdminPage)
- Compensation Modal (#compensationModal)
- fixStaffLeaveData
- Statutory Leave Policies & Entitlements
- apiSetGeminiApiKey
- apiSubmitCompensationClaim
- apiExportSystemData
- fixAccrualForAllStaff
- apiGetCurrentUser
- StaffManagementView.svelte
- ApplyLeaveView.svelte
- AgriLeave Comprehensive System & User Guide
- Action Confirm Modal (#actionConfirmModal)
- Add Staff Modal (#addStaffModal)
- Amend Leave Dates Modal (#amendLeaveModal)
- Application Details Modal (#applicationDetailsModal)
- Archived Applications Modal (#archivedApplicationsModal)
- Edit Staff Modal (#editStaffModal)
- Leave Liability Modal (#leaveLiabilityModal)
- Recalibrate Leave Modal (#recalibrateLeaveModal)
- System Diagnostics Modal (#systemDiagnosticsModal)
- Vacation Responder Modal (#vacationResponderModal)
- AgriLeave Enterprise System Overview
- Floating AI Assistant & Gemini Fallback Chain
- Google Workspace Integrations Specification
- Role-Based Access Control Specification
- MyApplicationsView.svelte
- leave-engine.test.mjs
- +layout.svelte
- notifySuccess
- DashboardView.svelte
- TeamWallchart.svelte
- TeamApprovalsView.svelte
- ReportsView.svelte
- login/+page.svelte
- HandoverView.svelte
- AiAssistantWidget.svelte
- HRDashboardView.svelte
- ai-assistant.ts
- package.json
- api.ts
- nav.svelte.ts
- dotenv
- scripts
- compilerOptions
- AgriLeave — Hostinger Deployment Guide (SvelteKit + MySQL)
- login/+server.ts
- schema.ts
- migrate-from-json.mjs
- auth.ts
- db.ts
- json-importer.ts
- @sveltejs/kit
- dependencies
- Acting Supervisor Delegation Modal (#actingSupervisorModal)
- mysql2
- svelte.config.js
- callback/+server.ts
- My Applications View (#myApplicationsPage)
- ConfirmDialog.svelte
- Team Applications View (#teamApplicationsPage)
- Staff Management View (#staffManagementPage)
- markdown.ts
- ambient.d.ts
- AIAssistantManager
- SessionUser
- Apply Leave View (#applyLeavePage)
- closeCommandPalette
- Data Storage & Dual Persistence Layer Spec

## God Nodes (most connected - your core abstractions)
1. `fromEngineResult()` - 76 edges
2. `fail()` - 73 edges
3. `requireUser()` - 52 edges
4. `notifySuccess()` - 48 edges
5. `requireAdminOrHR()` - 45 edges
6. `notifyError()` - 44 edges
7. `formatLocalDate()` - 39 edges
8. `isAdminOrHR()` - 35 edges
9. `readJsonBody()` - 28 edges
10. `insertAuditLog()` - 26 edges

## Surprising Connections (you probably didn't know these)
- `Leave Policies & Statutory Entitlements Spec` --semantically_similar_to--> `Statutory Leave Policies & Entitlements`  [INFERRED] [semantically similar]
  docs/AgriLeave_User_and_Admin_Guide.md → README.md
- `Year-End Processing & Easter Carryover Engine Spec` --semantically_similar_to--> `Year-End Processing & Dynamic Easter Expiry`  [INFERRED] [semantically similar]
  docs/AgriLeave_User_and_Admin_Guide.md → README.md
- `AdminManager` --references--> `Year-End Processing & Easter Carryover Engine Spec`  [EXTRACTED]
  Code.js → docs/AgriLeave_User_and_Admin_Guide.md
- `BlackoutPeriodManager` --references--> `Operational Blackout Periods Management Spec`  [EXTRACTED]
  Code.js → docs/AgriLeave_User_and_Admin_Guide.md
- `HolidayManager` --references--> `Kenya Gazetted Public Holidays Management Spec`  [EXTRACTED]
  Code.js → docs/AgriLeave_User_and_Admin_Guide.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **AI-Assisted Self-Service Interaction Workflow** — docs_screenshots_08_ai_assistant_widget, docs_screenshots_08_ai_assistant_action_chips, docs_screenshots_02_apply_leave_portal, docs_screenshots_03_leave_balance_breakdown_view [EXTRACTED 0.95]
- **End-to-End Leave Application and Multi-Tier Approval Workflow** — docs_screenshots_02_apply_leave_portal, docs_screenshots_05_team_approvals_view, docs_screenshots_06_hr_dashboard_endorsement_queue, docs_screenshots_04_my_applications_view [EXTRACTED 0.95]
- **Multi-Tier Approval Routing Flow (Supervisor Tier-1 & HR Tier-2)** — index_view_team_applications, index_view_hr_dashboard, code_api_process_application_decision, code_applicationsmanager, code_notificationmanager [EXTRACTED 1.00]
- **Executive Availability and Liability Governance Workflow** — docs_screenshots_01_dashboard_main_view, docs_screenshots_05_team_approvals_clash_detection, docs_screenshots_06_hr_dashboard_wallchart, docs_screenshots_06_hr_dashboard_liability_pool [INFERRED 0.90]
- **Statutory Entitlement and Year-End Rollover Governance Workflow** — docs_screenshots_03_leave_balance_carryover_easter, docs_screenshots_07_system_admin_year_end_engine, docs_screenshots_07_system_admin_recalibration, docs_screenshots_01_dashboard_holidays_widget [INFERRED 0.90]

## Communities (85 total, 27 thin omitted)

### Community 0 - "Code.js"
Cohesion: 0.02
Nodes (16): AbsenceDigestManager, ArchiveManager, AttachmentManager, CalendarSyncManager, CompensationManager, ConfigManager, DashboardManager, DiagnosticsManager (+8 more)

### Community 1 - "HR Dashboard View (#hrDashboardPage)"
Cohesion: 0.29
Nodes (7): apiGetHRDashboard, apiGetLeaveLiabilityReport, FinancialProvisionManager, Unconsumed Leave Liability Pool & Financial Provisioning, HR Governance Portal & Availability Wallchart Guide, Staff Availability Wallchart UI Component, HR Dashboard View (#hrDashboardPage)

### Community 2 - "System Architecture & GAS Engine"
Cohesion: 0.15
Nodes (15): AccrualManager, AdminManager, apiGetBootstrapData, apiProcessYearEnd, apiSubmitLeaveApplication, apiSyncSheetsDatabase, ApplicationsManager, DataManager (+7 more)

### Community 3 - "Apply for Leave Portal View"
Cohesion: 0.08
Nodes (33): Leave Balance Executive Cards, Kenya Gazetted Public Holidays Widget, AgriLeave Main Dashboard View, Dashboard Quick Actions Hub, Recent Applications Activity Table, Supervisor Pending Alert Banner, Medical Certificate & Attachment Uploader, Business Day Net Duration Calculator (+25 more)

### Community 5 - "navigateToPage Navigation Controller"
Cohesion: 0.26
Nodes (12): apiGetDashboardData, apiGetAllApplications(), Main Dashboard & Navigation Guide, AppState Global State Object, callGoogleScriptFunction RPC Invoker, ClientCache SWR Engine, navigateToPage Navigation Controller, Dashboard View (#dashboardPage) (+4 more)

### Community 6 - "fromEngineResult"
Cohesion: 0.05
Nodes (95): drizzle-orm, isSupervisorOrAbove(), normalizeRole(), db, fail(), fromEngineResult(), ok(), readJsonBody() (+87 more)

### Community 7 - "BlackoutPeriodManager"
Cohesion: 0.33
Nodes (6): apiDeleteBlackoutPeriod, apiGetBlackoutPeriods, apiSaveBlackoutPeriod, BlackoutPeriodManager, Operational Blackout Periods Management Spec, Blackout Period Modal (#blackoutPeriodModal)

### Community 9 - "leave-engine.ts"
Cohesion: 0.07
Nodes (100): isAdminOrHR(), pruneExpiredSessions(), withDbTransaction(), configureVacationResponder(), detailsTable(), disableVacationResponder(), escapeHtml(), formatDateDisplay() (+92 more)

### Community 10 - "SystemAdminView.svelte"
Cohesion: 0.03
Nodes (60): activeTab, AdminTab, ALERT_TOGGLES, appsFileName, appsJsonPayload, auditActionFilter, auditActionOptions, auditLogs (+52 more)

### Community 11 - "Gazetted Holiday Modal (#gazettedHolidayModal)"
Cohesion: 0.50
Nodes (4): apiAddGazettedHoliday, apiDeleteGazettedHoliday, apiGetGazettedHolidays, Gazetted Holiday Modal (#gazettedHolidayModal)

### Community 12 - "Handover Requests Modal (#handoverRequestsModal)"
Cohesion: 0.50
Nodes (4): apiGetMyHandoverRequests, apiRespondToHandover, apiToggleHandoverTask, Handover Requests Modal (#handoverRequestsModal)

### Community 13 - "System Administration View (#systemAdminPage)"
Cohesion: 0.33
Nodes (6): apiGetSystemDiagnostics, apiRecalibrateOverlappingLeaves, HolidayManager, Kenya Gazetted Public Holidays Management Spec, System Administration & Maintenance Portal Guide, System Administration View (#systemAdminPage)

### Community 16 - "Compensation Modal (#compensationModal)"
Cohesion: 0.67
Nodes (3): apiAdjustCompensationLeave, apiAwardCompensationLeave, Compensation Modal (#compensationModal)

### Community 17 - "fixStaffLeaveData"
Cohesion: 0.67
Nodes (3): apiFixAllStaffLeaveData(), apiFixStaffLeaveData(), fixStaffLeaveData()

### Community 18 - "Statutory Leave Policies & Entitlements"
Cohesion: 0.67
Nodes (3): 4-Tier Leave Deduction Priority Waterfall Spec, Leave Policies & Statutory Entitlements Spec, Statutory Leave Policies & Entitlements

### Community 25 - "StaffManagementView.svelte"
Cohesion: 0.05
Nodes (36): awardDays, awarding, awardMode, awardReason, awardTarget, closeResetPw(), compensationEnabled, copiedTempPw (+28 more)

### Community 26 - "ApplyLeaveView.svelte"
Cohesion: 0.05
Nodes (33): allowCompensationLeave, allowHandoverTasks, allowHourlyLeave, attachmentName, attachmentUrl, availableLeaveTypes, canSubmit, checking (+25 more)

### Community 42 - "MyApplicationsView.svelte"
Cohesion: 0.06
Nodes (33): amendApp, AmendBalancePreview, amendBlackouts, amendChecking, amendEnd, amending, amendNetDelta, amendPreview (+25 more)

### Community 43 - "leave-engine.test.mjs"
Cohesion: 0.10
Nodes (20): buildColumnMap(), createEmptyStore(), dialect, __dirname, evaluateWhere(), consume(), finishComparison(), isWord() (+12 more)

### Community 44 - "+layout.svelte"
Cohesion: 0.06
Nodes (32): accountModalOpen, activeNavItem, changingPassword, { children }, closeAccountModal(), config, confirmPassword, currentPassword (+24 more)

### Community 45 - "notifySuccess"
Cohesion: 0.12
Nodes (33): handleFileSelect(), handleSubmit(), loadApplications(), submitAmend(), submitCancel(), confirmDeactivate(), copyIssuedPassword(), loadStaff() (+25 more)

### Community 46 - "DashboardView.svelte"
Cohesion: 0.07
Nodes (27): absenceDigest, balances, calculateEasterForYear(), config, futureHolidays, isAdmin, isSupervisorOrAbove, loadError (+19 more)

### Community 47 - "TeamWallchart.svelte"
Cohesion: 0.08
Nodes (25): TeamAvailabilityPayload, csvCell(), data, dayHeaders, department, exportWallchartCsv(), filteredMatrix, handleDeptChange() (+17 more)

### Community 48 - "TeamApprovalsView.svelte"
Cohesion: 0.09
Nodes (27): actingActive, actingEmail, actingEndDate, actingNotes, actingStartDate, checkingClashId, clashResults, colleagues (+19 more)

### Community 49 - "ReportsView.svelte"
Cohesion: 0.08
Nodes (26): applications, appStatusFilter, currentYear, deficitFilter, departmentBreakdown, departments, displayApplicationStatus(), exportFilteredCsv() (+18 more)

### Community 50 - "login/+page.svelte"
Cohesion: 0.09
Nodes (23): api, dismissToast(), notifyInfo(), notifyWarning(), pushToast(), ToastItem, ToastKind, toastState (+15 more)

### Community 51 - "HandoverView.svelte"
Cohesion: 0.10
Nodes (25): claims, compensationEnabled, config, dateWorked, decideClaim(), decidingClaimId, estimatedDays, handovers (+17 more)

### Community 52 - "AiAssistantWidget.svelte"
Cohesion: 0.10
Nodes (21): ChatMessage, copiedId, createWelcomeMessage(), expanded, formatTime(), input, inputEl, isOpen (+13 more)

### Community 53 - "HRDashboardView.svelte"
Cohesion: 0.11
Nodes (20): svelte@^5.19.0, svelte, activeStaffCount, activeTab, departmentalSummary, endorse(), endorsingId, hrComments (+12 more)

### Community 54 - "ai-assistant.ts"
Cohesion: 0.13
Nodes (19): AiAssistantResult, askLeaveAssistant(), AVAILABLE_MODELS_TTL_MS, CachedEntry, ChatTurn, clearWorkingModelConfig(), GEMINI_MODEL_FALLBACK_CHAIN, getOrderedGeminiModelsToTry() (+11 more)

### Community 55 - "package.json"
Cohesion: 0.14
Nodes (17): devDependencies, drizzle-kit@^0.30.6, svelte-check@^4.1.4, tailwindcss@^4.0.0, @tailwindcss/vite@^4.0.0, typescript@^5.7.3, vite@^6.1.0, name (+9 more)

### Community 56 - "api.ts"
Cohesion: 0.11
Nodes (17): ApiError, apiFetch(), ApiResponse, BalanceCheckResult, BlackoutPeriod, BootstrapPayload, CompensationClaim, DashboardPayload (+9 more)

### Community 57 - "nav.svelte.ts"
Cohesion: 0.19
Nodes (14): navigateAction(), ApplyLeavePrefill, getInitialViewFromUrl(), navigateToApplication(), navigateToApplyLeave(), setActiveView(), VALID_VIEWS, ViewId (+6 more)

### Community 58 - "dotenv"
Cohesion: 0.18
Nodes (6): dotenv@^16.4.7, dotenv, args, dirIdx, skipDb, MIGRATIONS_DIR

### Community 59 - "scripts"
Cohesion: 0.15
Nodes (13): scripts, build, check, db:generate, db:import-json, db:migrate, db:push, db:seed-admin (+5 more)

### Community 60 - "compilerOptions"
Cohesion: 0.15
Nodes (12): ./.svelte-kit/tsconfig.json, compilerOptions, allowJs, checkJs, esModuleInterop, forceConsistentCasingInFileNames, moduleResolution, resolveJsonModule (+4 more)

### Community 61 - "AgriLeave — Hostinger Deployment Guide (SvelteKit + MySQL)"
Cohesion: 0.17
Nodes (11): 1. Prerequisites, 2. Create the MySQL Database (Hostinger hPanel), 3. Upload / Clone the Application, 4. Configure `.env`, 5. One-Command Hostinger Setup & Build, 7. Start with PM2 (Hostinger VPS) or Node.js Startup, 8. Reverse Proxy (Nginx on VPS), 9. Post-Deployment Verification (+3 more)

### Community 62 - "login/+server.ts"
Cohesion: 0.27
Nodes (10): extractValidIp(), failedLoginAttempts, formatDbError(), getRateLimitRetryAfterSeconds(), isLoopbackIp(), POST(), pruneExpiredAttempts(), RateLimitEntry (+2 more)

### Community 63 - "schema.ts"
Cohesion: 0.17
Nodes (11): blackoutPeriods, BlackoutPeriodSelect, CompensationAwardSelect, compensationClaims, CompensationClaimSelect, gazettedHolidays, GazettedHolidaySelect, LeaveApplicationSelect (+3 more)

### Community 64 - "migrate-from-json.mjs"
Cohesion: 0.35
Nodes (10): main(), normalizeEmail(), parseArgs(), readJsonIfExists(), toDateOnly(), toDateTime(), toDec(), toInt() (+2 more)

### Community 65 - "auth.ts"
Cohesion: 0.31
Nodes (10): authenticateUser(), changeUserPassword(), clearSessionCookie(), deleteSession(), ensureSchemaTablesExist(), ensureSuperAdminSeeded(), hashPassword(), SESSION_COOKIE_NAME (+2 more)

### Community 66 - "db.ts"
Cohesion: 0.20
Nodes (4): DbSchema, DbTransaction, DrizzleDb, pool

### Community 67 - "json-importer.ts"
Cohesion: 0.25
Nodes (10): extractArray(), importLegacyJsonData(), JsonImportPayload, toDateObj(), toDateStr(), toDec(), EngineResult, auditLogs (+2 more)

### Community 68 - "@sveltejs/kit"
Cohesion: 0.24
Nodes (6): @sveltejs/kit@^2.15.2, @sveltejs/kit, applySecurityHeaders(), handle(), PASSWORD_CHANGE_ALLOWED_API_PATHS, getSessionUser()

### Community 69 - "dependencies"
Cohesion: 0.25
Nodes (8): dependencies, drizzle-orm@^0.41.0, @fortawesome/fontawesome-free@^6.7.2, googleapis@^144.0.0, nodemailer@^6.10.0, @fortawesome/fontawesome-free, googleapis, nodemailer

### Community 71 - "mysql2"
Cohesion: 0.33
Nodes (6): bcryptjs@^2.4.3, mysql2@^3.12.0, bcryptjs, mysql2, main(), parseArgs()

### Community 72 - "svelte.config.js"
Cohesion: 0.29
Nodes (5): @sveltejs/adapter-node@^5.2.12, @sveltejs/vite-plugin-svelte@^5.0.3, @sveltejs/adapter-node, @sveltejs/vite-plugin-svelte, config

### Community 73 - "callback/+server.ts"
Cohesion: 0.52
Nodes (6): clearMustChangePassword(), createSession(), findActiveStaffByEmail(), setSessionCookie(), GET(), loginError()

### Community 74 - "My Applications View (#myApplicationsPage)"
Cohesion: 0.33
Nodes (6): apiCancelApplication, apiGetMyApplications, apiGetUserBalance, Tracking Applications & Detailed Balances Guide, My Applications View (#myApplicationsPage), Leave Balance View (#myBalancePage)

### Community 75 - "ConfirmDialog.svelte"
Cohesion: 0.33
Nodes (3): dialogEl, {
		open = false,
		title,
		message,
		confirmLabel = 'Confirm',
		cancelLabel = 'Cancel',
		tone = 'brand',
		busy = false,
		onConfirm,
		onCancel
	}, toneConfig

### Community 76 - "Team Applications View (#teamApplicationsPage)"
Cohesion: 0.40
Nodes (5): apiBatchProcessDecisions, apiGetTeamApplications, apiProcessApplicationDecision, Supervisor Review, Approvals & Acting Delegation Guide, Team Applications View (#teamApplicationsPage)

### Community 77 - "Staff Management View (#staffManagementPage)"
Cohesion: 0.40
Nodes (5): apiCreateStaff, apiDeleteStaff, apiGetAllStaff, apiUpdateStaff, Staff Management View (#staffManagementPage)

### Community 78 - "markdown.ts"
Cohesion: 0.50
Nodes (4): InlineToken, MarkdownBlock, parseInlineMarkdown(), parseMarkdownBlocks()

### Community 79 - "ambient.d.ts"
Cohesion: 0.40
Nodes (3): bcryptjs, nodemailer, Transporter

### Community 80 - "AIAssistantManager"
Cohesion: 0.67
Nodes (4): AIAssistantManager, apiAskLeaveAssistant, Floating AI Assistant & Role Grounding Guide, Floating AI Assistant Widget (#aiChatPanel)

### Community 81 - "SessionUser"
Cohesion: 0.67
Nodes (3): App, Locals, SessionUser

### Community 82 - "Apply Leave View (#applyLeavePage)"
Cohesion: 1.00
Nodes (3): Staff Leave Application Workflow (Daily & Hourly), Apply Leave Modal (#applyLeaveModal), Apply Leave View (#applyLeavePage)

### Community 83 - "closeCommandPalette"
Cohesion: 1.00
Nodes (3): closeCommandPalette(), executePaletteEntry(), handlePaletteKeydown()

## Knowledge Gaps
- **67 isolated node(s):** `./.svelte-kit/tsconfig.json`, `apiBatchProcessDecisions`, `apiCancelApplication`, `apiCreateStaff`, `apiDeleteStaff` (+62 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 670 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **27 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `svelte` connect `HRDashboardView.svelte` to `MyApplicationsView.svelte`, `SystemAdminView.svelte`, `DashboardView.svelte`, `TeamWallchart.svelte`, `TeamApprovalsView.svelte`, `ReportsView.svelte`, `login/+page.svelte`, `HandoverView.svelte`, `package.json`, `StaffManagementView.svelte`?**
  _High betweenness centrality (0.219) - this node is a cross-community bridge._
- **What connects `./.svelte-kit/tsconfig.json`, `apiBatchProcessDecisions`, `apiCancelApplication` to the rest of the system?**
  _67 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Code.js` be split into smaller, more focused modules?**
  _Cohesion score 0.01818181818181818 - nodes in this community are weakly interconnected._
- **Why does `drizzle-orm` connect `fromEngineResult` to `auth.ts`, `db.ts`, `json-importer.ts`, `dependencies`, `leave-engine.ts`, `package.json`, `schema.ts`?**
  _High betweenness centrality (0.108) - this node is a cross-community bridge._
- **Should `Apply for Leave Portal View` be split into smaller, more focused modules?**
  _Cohesion score 0.07575757575757576 - nodes in this community are weakly interconnected._
- **Why does `@sveltejs/kit` connect `@sveltejs/kit` to `auth.ts`, `db.ts`, `fromEngineResult`, `callback/+server.ts`, `package.json`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Should `fromEngineResult` be split into smaller, more focused modules?**
  _Cohesion score 0.05244231345519928 - nodes in this community are weakly interconnected._