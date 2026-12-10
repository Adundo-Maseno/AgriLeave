<script lang="ts">
	import { appState } from '$lib/nav.svelte';
	import DashboardView from '$lib/components/DashboardView.svelte';
	import ApplyLeaveView from '$lib/components/ApplyLeaveView.svelte';
	import MyApplicationsView from '$lib/components/MyApplicationsView.svelte';
	import TeamApprovalsView from '$lib/components/TeamApprovalsView.svelte';
	import HandoverView from '$lib/components/HandoverView.svelte';
	import HRDashboardView from '$lib/components/HRDashboardView.svelte';
	import StaffManagementView from '$lib/components/StaffManagementView.svelte';
	import ReportsView from '$lib/components/ReportsView.svelte';
	import SystemAdminView from '$lib/components/SystemAdminView.svelte';
</script>

{#if appState.activeView === 'dashboard'}
	<DashboardView />
{:else if appState.activeView === 'apply'}
	<ApplyLeaveView />
{:else if appState.activeView === 'my-applications'}
	<MyApplicationsView />
{:else if appState.activeView === 'team'}
	<TeamApprovalsView />
{:else if appState.activeView === 'handover'}
	<HandoverView />
{:else if appState.activeView === 'hr'}
	<HRDashboardView />
{:else if appState.activeView === 'staff'}
	<StaffManagementView />
{:else if appState.activeView === 'reports'}
	<ReportsView />
{:else if appState.activeView === 'admin'}
	<SystemAdminView />
{/if}
