import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import * as api from "../api/client";
import { useProjects } from "../hooks/useProjects";
import { parseMetrics } from "../lib/metrics";
import { Header } from "./layout/Header";
import { NotificationBanner } from "./layout/NotificationBanner";
import { Sidebar } from "./layout/Sidebar";
import { DiagNotifier } from "./DiagNotifier";

export function Layout({ children }: { children: React.ReactNode }) {
	const location = useLocation();
	const navigate = useNavigate();

	const { data: me, isLoading: authLoading } = useQuery({
		queryKey: ["auth", "me"],
		queryFn: () => api.getMe(),
		retry: false,
		refetchInterval: (query) => (query.state.data?.authenticated ? 5 * 60 * 1000 : false),
	});

	useEffect(() => {
		const handleUnauthorized = () => {
			navigate({ to: "/login" });
		};
		window.addEventListener("dequel:unauthorized", handleUnauthorized);
		return () => window.removeEventListener("dequel:unauthorized", handleUnauthorized);
	}, [navigate]);

	useEffect(() => {
		if (authLoading) return;
		if (location.pathname === "/login" || location.pathname === "/register") {
			if (me?.authenticated) {
				navigate({ to: "/" });
			}
			return;
		}
		if (!me?.authenticated) {
			navigate({ to: "/login" });
		}
	}, [me, authLoading, location.pathname, navigate]);

	const isAuthPage = location.pathname === "/login" || location.pathname === "/register";

	const { data: projects = [] } = useProjects({ enabled: !!me?.authenticated && !isAuthPage });
	const [projectSelectorOpen, setProjectSelectorOpen] = useState(false);
	const [sidebarOpen, setSidebarOpen] = useState(false);

	useEffect(() => {
		setSidebarOpen(false);
	}, [location.pathname, location.search]);

	const { data: metricsText } = useQuery({
		queryKey: ["metrics"],
		queryFn: () => api.getMetrics(),
		refetchInterval: 15000,
	});

	const metrics = metricsText ? parseMetrics(metricsText) : null;

	const [notification, setNotification] = useState<{
		type: "success" | "error";
		message: string;
	} | null>(null);

	useEffect(() => {
		const params = new URLSearchParams(location.search);
		const ghConnected = params.get("github");
		if (ghConnected === "connected") {
			setNotification({
				type: "success",
				message: "GitHub account connected successfully",
			});
		} else if (ghConnected?.startsWith("error=")) {
			setNotification({
				type: "error",
				message: decodeURIComponent(ghConnected.replace("error=", "")),
			});
		}
		if (ghConnected) {
			const newParams = new URLSearchParams(location.search);
			newParams.delete("github");
			const qs = newParams.toString();
			navigate({
				to: location.pathname,
				search: qs ? Object.fromEntries(newParams) : {},
			} as any);
		}

		const onNotification = (e: Event) => {
			const detail = (e as CustomEvent).detail;
			setNotification({
				type: detail.type,
				message: detail.message,
			});
		};
		window.addEventListener("opencode:notification", onNotification);
		return () => window.removeEventListener("opencode:notification", onNotification);
	}, [location.search, location.pathname, navigate]);

	useEffect(() => {
		if (!notification) return;
		const t = setTimeout(() => setNotification(null), 6000);
		return () => clearTimeout(t);
	}, [notification]);

	const match = location.pathname.match(/\/project\/([^/]+)/);
	const currentProjectId = match ? match[1] : null;
	const currentProject = projects.find((p) => p.id === currentProjectId);

	if (isAuthPage) {
		return <div className="min-h-screen bg-[#070708]">{children}</div>;
	}

	return (
		<div className="flex min-h-screen bg-[#070708] text-zinc-100 font-sans antialiased overflow-x-hidden">
			<Sidebar
				projects={projects}
				currentProject={currentProject}
				currentProjectId={currentProjectId}
				projectSelectorOpen={projectSelectorOpen}
				setProjectSelectorOpen={setProjectSelectorOpen}
				metrics={metrics}
				location={location}
				navigate={navigate}
				sidebarOpen={sidebarOpen}
				setSidebarOpen={setSidebarOpen}
				instanceRole={me?.instanceRole}
			/>

			<div className="flex-1 flex flex-col min-w-0 relative lg:ml-64">
				<Header
					currentProject={currentProject}
					currentProjectId={currentProjectId}
					location={location}
					setSidebarOpen={setSidebarOpen}
				/>

				<NotificationBanner notification={notification} onClose={() => setNotification(null)} />
				<DiagNotifier enabled={!!me?.authenticated} />

				<main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-auto">{children}</main>
			</div>
		</div>
	);
}
