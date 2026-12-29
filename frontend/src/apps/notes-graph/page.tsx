import { FaX } from "react-icons/fa6";
import { GraphEditor } from "../../engine/graph";
import type { GraphEditorOptions } from "../../engine/graph";
import { useEnvironments } from "../../core/environments/context";
import { FaInstagram, FaGithub, FaFacebook } from "react-icons/fa";
import { IoPersonCircleSharp } from "react-icons/io5";


type PersonProfile = {
	id: number;
	fullName: string;
	age: number;
	location: string;
	jobTitle: string;
	bio: string;
	email: string;
};

type SocialAccount = {
	id: number;
	handle: string;
	followers: number;
	category: string;
	verified: boolean;
	platform: string;
	url: string;
};

const personProfiles: PersonProfile[] = [
	{
		id: 123,
		fullName: "John Doe",
		age: 31,
		location: "Lyon, FR",
		jobTitle: "Product Designer",
		bio: "Design systems and social products.",
		email: "john.doe@example.com",
	},
	{
		id: 124,
		fullName: "Jane Roe",
		age: 28,
		location: "Paris, FR",
		jobTitle: "Growth Analyst",
		bio: "Audience and campaign analytics specialist.",
		email: "jane.roe@example.com",
	},
];

const instagramAccounts: SocialAccount[] = [
	{
		id: 7374,
		handle: "@john.doe123",
		followers: 18420,
		category: "Personal Blog",
		verified: false,
		platform: "Instagram",
		url: "https://instagram.com/john.doe123",
	},
	{
		id: 7375,
		handle: "@jane.analytics",
		followers: 54120,
		category: "Creator",
		verified: true,
		platform: "Instagram",
		url: "https://instagram.com/jane.analytics",
	},
];

const facebookAccounts: SocialAccount[] = [
	{
		id: 9101,
		handle: "john.doe.design",
		followers: 9420,
		category: "Public Figure",
		verified: false,
		platform: "Facebook",
		url: "https://facebook.com/john.doe.design",
	},
	{
		id: 9102,
		handle: "jane.roe.analytics",
		followers: 12310,
		category: "Business",
		verified: true,
		platform: "Facebook",
		url: "https://facebook.com/jane.roe.analytics",
	},
];

const xAccounts: SocialAccount[] = [
	{
		id: 8801,
		handle: "@johndoe_design",
		followers: 28750,
		category: "Design",
		verified: true,
		platform: "X",
		url: "https://x.com/johndoe_design",
	},
	{
		id: 8802,
		handle: "@jane_growth",
		followers: 34110,
		category: "Marketing",
		verified: false,
		platform: "X",
		url: "https://x.com/jane_growth",
	},
];

const githubAccounts: SocialAccount[] = [
	{
		id: 6601,
		handle: "johndoe",
		followers: 520,
		category: "Open Source",
		verified: false,
		platform: "GitHub",
		url: "https://github.com/johndoe",
	},
	{
		id: 6602,
		handle: "janeroe",
		followers: 980,
		category: "Data & Analytics",
		verified: false,
		platform: "GitHub",
		url: "https://github.com/janeroe",
	},
];

const personById = new Map(personProfiles.map((profile) => [String(profile.id), profile]));
const instagramById = new Map(instagramAccounts.map((account) => [String(account.id), account]));
const facebookById = new Map(facebookAccounts.map((account) => [String(account.id), account]));
const xById = new Map(xAccounts.map((account) => [String(account.id), account]));
const githubById = new Map(githubAccounts.map((account) => [String(account.id), account]));

const findEntity = (entityType: string, entityId: string | number) => {
	const id = String(entityId);
	if (entityType === "person") {
		return personById.get(id) ?? null;
	}
	if (entityType === "instagram account") {
		return instagramById.get(id) ?? null;
	}
	if (entityType === "facebook account") {
		return facebookById.get(id) ?? null;
	}
	if (entityType === "x account") {
		return xById.get(id) ?? null;
	}
	if (entityType === "github account") {
		return githubById.get(id) ?? null;
	}
	return null;
};

const platformIcon: Record<string, React.ReactNode> = {
	"Instagram": <FaInstagram className="text-pink-500" />,
	"Facebook": <FaFacebook className="text-blue-600" />,
	"X": <FaX className="text-gray-300" />,
	"GitHub": <FaGithub className="text-gray-300" />,
};

const graphOptions: GraphEditorOptions = {
	storageKey: "polarstar.graph.session.v3",
	cardWidth: 220,
	cardHeight: 50,
	minZoom: 0.5,
	maxZoom: 1,
	linkSpread: 30,
	anchorMode: "center",
	cardForEntity: (entityType, entityId, card) => (
		(() => {
			const entity = findEntity(entityType, entityId);
			if (!entity) {
				return (
					<div className="w-full rounded-md border border-white/15 bg-black/40 px-2 py-1 text-sm text-slate-100 select-none">
						<div className="truncate font-medium">{card.title}</div>
						<div className="truncate text-[11px] text-slate-300">
							{entityType} · {entityId}
						</div>
					</div>
				);
			}

			if (entityType === "person") {
				const person = entity as PersonProfile;
				return (
					<div className="w-full rounded-md border border-cyan-300/20 bg-cyan-500/10 px-2 py-1 text-sm text-slate-100 select-none">
						<div className="flex items-center gap-1">
							<IoPersonCircleSharp className="text-gray-300 w-4 h-4" />
							<div className="truncate font-semibold text-sm">{person.fullName}</div>
						</div>
						<div className="truncate text-[11px] text-cyan-100/90">
							{person.jobTitle} · {person.location}
						</div>
					</div>
				);
			}

			const social = entity as SocialAccount;
			const styleByEntityType: Record<string, string> = {
				"instagram account": "border-fuchsia-300/20 bg-fuchsia-500/10 text-fuchsia-100/90",
				"facebook account": "border-blue-300/20 bg-blue-500/10 text-blue-100/90",
				"x account": "border-slate-300/20 bg-slate-500/10 text-slate-100/90",
				"github account": "border-amber-300/20 bg-amber-500/10 text-amber-100/90",
			};
			const styleClass = styleByEntityType[entityType] ?? styleByEntityType["instagram account"];
			return (
				<div className={`w-full rounded-md border px-2 py-1 text-sm text-slate-100 ${styleClass} select-none`}>
					<div className="flex flex-row items-top justify-between">
						<div className="flex items-center gap-1 text-[11px] text-slate-400">
							{platformIcon[social.platform] ?? "🔗"}
							{social.platform}
						</div>
						<div className="truncate font-semibold">{social.handle}</div>
					</div>
					<div className="truncate text-[11px]">
						{social.category} · {social.followers.toLocaleString()} followers
						{social.verified ? " · verified" : ""}
					</div>
				</div>
			);
		})()
	),
	detailsForEntity: (entityType, entityId) => {
		const entity = findEntity(entityType, entityId);
		if (!entity) {
			return <div className="text-xs text-slate-400">No data found for this entity.</div>;
		}

		if (entityType === "person") {
			const person = entity as PersonProfile;
			return (
				<div className="space-y-1 text-xs text-slate-200">
					<div>
						<span className="text-slate-400">Age:</span> {person.age}
					</div>
					<div>
						<span className="text-slate-400">Email:</span> {person.email}
					</div>
					<div>
						<span className="text-slate-400">Bio:</span> {person.bio}
					</div>
				</div>
			);
		}

		const social = entity as SocialAccount;
		return (
			<div className="space-y-1 text-xs text-slate-200">
				<div>
					<span className="text-slate-400">Platform:</span> {social.platform}
				</div>
				<div>
					<span className="text-slate-400">URL:</span> {social.url}
				</div>
				<div>
					<span className="text-slate-400">Verified:</span> {social.verified ? "Yes" : "No"}
				</div>
			</div>
		);
	},
	defaultCards: [
		{ id: "person-123", title: "John Doe", x: -180, y: -80, entityType: "person", entityId: 123 },
		{ id: "person-124", title: "Jane Roe", x: -260, y: 150, entityType: "person", entityId: 124 },
		{
			id: "instagram-7374",
			title: "@john.doe123",
			x: 140,
			y: 90,
			entityType: "instagram account",
			entityId: 7374,
		},
		{
			id: "instagram-7375",
			title: "@jane.analytics",
			x: 230,
			y: -80,
			entityType: "instagram account",
			entityId: 7375,
		},
		{
			id: "facebook-9101",
			title: "john.doe.design",
			x: 390,
			y: 30,
			entityType: "facebook account",
			entityId: 9101,
		},
		{
			id: "x-8801",
			title: "@johndoe_design",
			x: -10,
			y: -230,
			entityType: "x account",
			entityId: 8801,
		},
		{
			id: "github-6601",
			title: "johndoe",
			x: 360,
			y: -210,
			entityType: "github account",
			entityId: 6601,
		},
		{ id: "node-3", title: "UML Label", x: 120, y: -140 },
		{ id: "node-4", title: "Engagement Campaign", x: -20, y: 220 },
	],
	defaultLinks: [
		{ id: "link-1", from: "person-123", to: "instagram-7374" },
		{ id: "link-2", from: "person-124", to: "instagram-7375" },
		{ id: "link-3", from: "instagram-7374", to: "node-4" },
		{ id: "link-4", from: "instagram-7375", to: "node-4" },
		{ id: "link-5", from: "person-123", to: "facebook-9101" },
		{ id: "link-6", from: "person-123", to: "x-8801" },
		{ id: "link-7", from: "person-123", to: "github-6601" },
	],
};

export default function GraphPage() {
	const { active } = useEnvironments();
	return <GraphEditor key={active?.id} options={{ ...graphOptions, storageKey: `serverhub.graph.${active?.id}` }} />;
}
