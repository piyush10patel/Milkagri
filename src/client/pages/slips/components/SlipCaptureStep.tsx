import { useRef } from 'react';
import { Camera, ImagePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import type { FarmerRosterEntry } from '@/lib/slips/types';

interface SlipCaptureStepProps {
  roster: FarmerRosterEntry[];
  villageId: string;
  onVillageChange: (villageId: string) => void;
  collectionDate: string;
  onDateChange: (date: string) => void;
  deliverySession: 'morning' | 'evening';
  onSessionChange: (session: 'morning' | 'evening') => void;
  onImageSelected: (file: File) => void;
}

export function SlipCaptureStep({
  roster,
  villageId,
  onVillageChange,
  collectionDate,
  onDateChange,
  deliverySession,
  onSessionChange,
  onImageSelected,
}: SlipCaptureStepProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const villageOptions = Array.from(
    new Map(roster.map((f) => [f.villageId, f.village])).entries(),
  ).map(([value, label]) => ({ value, label }));

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) onImageSelected(file);
    e.target.value = '';
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Select
          label="Village"
          value={villageId}
          onChange={(e) => onVillageChange(e.target.value)}
          options={villageOptions}
          placeholder={villageOptions.length === 0 ? 'Sync roster first' : 'Select village'}
        />
        <div className="space-y-1.5">
          <label className="block text-sm font-medium text-neutral-700">Collection date</label>
          <input
            type="date"
            value={collectionDate}
            onChange={(e) => onDateChange(e.target.value)}
            className="block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-200 focus:border-primary-400"
          />
        </div>
        <Select
          label="Session"
          value={deliverySession}
          onChange={(e) => onSessionChange(e.target.value as 'morning' | 'evening')}
          options={[
            { value: 'morning', label: 'Morning' },
            { value: 'evening', label: 'Evening' },
          ]}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => cameraInputRef.current?.click()} disabled={!villageId}>
          <Camera className="h-4 w-4" />
          Capture slip photo
        </Button>
        <Button type="button" variant="secondary" onClick={() => galleryInputRef.current?.click()} disabled={!villageId}>
          <ImagePlus className="h-4 w-4" />
          Upload from gallery
        </Button>
        {!villageId && <p className="text-xs text-neutral-400 self-center">Select a village to start capturing.</p>}
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFileChange}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />
    </div>
  );
}
