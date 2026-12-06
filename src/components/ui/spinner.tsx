// The one spinning icon. The shape turns inside the SVG (SMIL, about the viewBox centre at 12,12) rather than the
// whole element turning under CSS animate-spin: WebKit snaps a rotated layer to whole device pixels, so at sizes
// such as 14px under a 0.9 zoom the pivot landed beside the centre and the circle wobbled. Rotating in SVG user
// space has no layer to snap. npm run check rejects animate-spin elsewhere (scripts/check-architecture.ts).
import { cn } from "cn"

const DASHES = [
  "M10.1 2.182a10 10 0 0 1 3.8 0",
  "M13.9 21.818a10 10 0 0 1-3.8 0",
  "M17.609 3.721a10 10 0 0 1 2.69 2.7",
  "M2.182 13.9a10 10 0 0 1 0-3.8",
  "M20.279 17.609a10 10 0 0 1-2.7 2.69",
  "M21.818 10.1a10 10 0 0 1 0 3.8",
  "M3.721 6.391a10 10 0 0 1 2.7-2.69",
  "M6.391 20.279a10 10 0 0 1-2.69-2.7",
]

/** Lucide's loader-circle and circle-dashed paths. */
const SHAPES = {
  arc: <path d="M21 12a9 9 0 1 1-6.219-8.56" />,
  dashed: DASHES.map((d) => <path key={d} d={d} />),
}

function Spinner({
  className,
  shape = "arc",
  seconds = 1,
  ...props
}: React.ComponentProps<"svg"> & { shape?: keyof typeof SHAPES; seconds?: number }) {
  return (
    <svg
      data-slot="spinner"
      role="status"
      aria-label="Loading"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-4 shrink-0", className)}
      {...props}
    >
      <g>
        {SHAPES[shape]}
        <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur={`${seconds}s`} repeatCount="indefinite" />
      </g>
    </svg>
  )
}

export { Spinner }
