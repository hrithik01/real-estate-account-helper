// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			company: { id: number; name: string; code: string; color: string; legal_name: string | null } | null;
			companies: NonNullable<Locals['company']>[];
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
