import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch } from "lucide-react";
import * as api from "../../../api/client";
import type { Environment, GrantInput, ProjectAccess } from "../../../types";
import { AccessTeamCard } from "./AccessTeamCard";
import { GrantsCard } from "./GrantsCard";

interface AccessTabProps {
	projectId: string;
	access: ProjectAccess;
	environment: Environment | null;
}

export function AccessTab({ projectId, access, environment }: AccessTabProps) {
	const queryClient = useQueryClient();

	const { data: users, isError: usersUnavailable } = useQuery({
		queryKey: ["users"],
		queryFn: () => api.listUsers(),
		retry: false,
	});

	const { data: environmentAccess } = useQuery({
		queryKey: ["environment-access", environment?.id],
		queryFn: () => api.getEnvironmentAccess(projectId, environment!.id),
		enabled: !!environment,
		retry: false,
	});

	const replaceProjectGrants = async (grants: GrantInput[]) => {
		await api.putProjectAccess(projectId, grants);
		await queryClient.invalidateQueries({ queryKey: ["project-access", projectId] });
	};

	const replaceEnvironmentGrants = async (grants: GrantInput[]) => {
		if (!environment) return;
		await api.putEnvironmentAccess(projectId, environment.id, grants);
		await queryClient.invalidateQueries({ queryKey: ["environment-access", environment.id] });
	};

	return (
		<div className="space-y-6">
			<AccessTeamCard projectId={projectId} team={access.team} />

			<GrantsCard
				title="Project Access"
				description="Direct grants on this project, applied across all of its environments."
				emptyLabel="Nobody holds a direct grant. Team members and instance admins still have access through their roles."
				grants={access.grants}
				users={users}
				usersUnavailable={usersUnavailable}
				onReplace={replaceProjectGrants}
			/>

			{environment && (
				<GrantsCard
					title="Environment Access"
					description={
						environmentAccess
							? `Direct grants scoped to the ${environmentAccess.environmentName} environment, overriding project-level roles.`
							: `Direct grants scoped to the ${environment.name} environment, overriding project-level roles.`
					}
					emptyLabel="Everyone falls back to their project-level access for this environment."
					grants={environmentAccess?.grants ?? []}
					users={users}
					usersUnavailable={usersUnavailable}
					onReplace={replaceEnvironmentGrants}
				/>
			)}

			{environment && (
				<div className="flex items-start gap-2 text-[11px] text-muted-foreground px-1">
					<GitBranch className="h-3.5 w-3.5 shrink-0 mt-0.5" />
					<span>
						Environment grants follow the environment selected in the switcher above. Switch environments to manage
						their individual access.
					</span>
				</div>
			)}
		</div>
	);
}
