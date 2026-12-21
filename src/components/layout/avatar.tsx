import Image from "next/image";

type AvatarProps = { name: string; image: string | null; size?: number };

/** GitHub avatar, or initials when the user has none (e.g. test users). */
export function Avatar({ name, image, size = 32 }: AvatarProps) {
  if (image) {
    return <Image src={image} alt="" width={size} height={size} className="rounded-pill border border-line" />;
  }
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-flex items-center justify-center rounded-pill bg-ink text-xs font-bold uppercase text-canvas"
    >
      {name.slice(0, 2)}
    </span>
  );
}
