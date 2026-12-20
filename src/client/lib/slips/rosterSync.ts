// Pulls the village/farmer roster from the server and caches it into
// IndexedDB so farmer matching works with zero network access afterwards.

import { api } from '@/lib/api';
import { replaceFarmerRoster, getRosterMeta, getAllFarmers } from './offlineDb';
import type { FarmerRosterEntry, RosterMeta } from './types';

interface VillageFarmerDto {
  id: string;
  villageId: string;
  name: string;
  isActive: boolean;
  updatedAt: string;
}

interface VillageDto {
  id: string;
  name: string;
  isActive: boolean;
  farmers: VillageFarmerDto[];
}

interface VillagesResponse {
  items: VillageDto[];
}

export interface RosterSyncResult {
  villageCount: number;
  farmerCount: number;
  syncedAt: number;
}

/**
 * Fetches every village + farmer from the server and replaces the local
 * roster cache wholesale. The DB's single `name` column becomes name_hi
 * (farmer names here are already recorded in Devanagari); name_en has no
 * server-side counterpart yet, and aliases are a device-local addition a
 * field worker can build up over time (see offlineDb.addFarmerAlias) — a
 * full sync never clears aliases, it only replaces the roster rows that
 * came from the server.
 */
export async function syncFarmerRoster(): Promise<RosterSyncResult> {
  // Preserve locally-added aliases across a re-sync.
  const previousByFarmerId = new Map<string, FarmerRosterEntry>();
  for (const farmer of await getAllFarmers()) {
    previousByFarmerId.set(farmer.id, farmer);
  }

  const { items: villages } = await api.get<VillagesResponse>('/api/milk-collections/villages');

  const roster: FarmerRosterEntry[] = villages.flatMap((village) =>
    village.farmers
      .filter((farmer) => farmer.isActive)
      .map((farmer) => ({
        id: farmer.id,
        name_hi: farmer.name,
        name_en: undefined,
        village: village.name,
        villageId: farmer.villageId,
        aliases: previousByFarmerId.get(farmer.id)?.aliases ?? [],
        isActive: farmer.isActive,
        updatedAt: farmer.updatedAt,
      })),
  );

  await replaceFarmerRoster(roster);

  return {
    villageCount: villages.length,
    farmerCount: roster.length,
    syncedAt: Date.now(),
  };
}

export async function getCachedRosterMeta(): Promise<RosterMeta | undefined> {
  return getRosterMeta();
}
