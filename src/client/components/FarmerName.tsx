import { cn } from '@/lib/cn';

interface FarmerNameProps {
  name: string;
  nameHi?: string | null;
  className?: string;
}

/** A farmer's saved name, with their Hindi-script name beneath it when known. */
export function FarmerName({ name, nameHi, className }: FarmerNameProps) {
  const showHindi = !!nameHi && nameHi.trim() !== name.trim();
  return (
    <span className={cn('block min-w-0', className)}>
      <span className="block truncate">{name}</span>
      {showHindi && (
        <span lang="hi" className="block truncate text-xs font-normal text-gray-500">
          {nameHi}
        </span>
      )}
    </span>
  );
}

/** Single-line form for inputs and titles: "Ramlal · रामलाल". */
export function farmerLabel(name: string, nameHi?: string | null): string {
  return nameHi && nameHi.trim() !== name.trim() ? `${name} · ${nameHi}` : name;
}
