import Image from "next/image";
import { initials } from "@/lib/initials";

type AvatarProps = {
  /** Display name (falls back to username) — used for the initials when there is no picture. */
  name: string;
  image: string | null;
  size?: number;
};

const MIN_FONT_PX = 12;
const FONT_TO_SIZE = 0.4;

/** GitHub avatar, or initials when the user has none (e.g. test users). Initials scale with the circle. */
export function Avatar({ name, image, size = 32 }: AvatarProps) {
  if (image) {
    return <Image src={image} alt="" width={size} height={size} className="rounded-pill border border-line" />;
  }
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.max(MIN_FONT_PX, Math.round(size * FONT_TO_SIZE)) }}
      className="inline-flex shrink-0 items-center justify-center rounded-pill bg-ink font-bold uppercase leading-none text-canvas"
    >
      {initials({ name })}
    </span>
  );
}
