import Link from 'next/link';
import { BrandWordmark } from '@/components/brand';

export default function HomePage() {
  return (
    <div className="flex flex-col justify-center flex-1 px-6 py-16 max-w-2xl mx-auto">
      <BrandWordmark className="mb-5" />
      <h1 className="sr-only">ScribbleSVG</h1>
      <p className="text-fd-muted-foreground text-lg mb-8 leading-relaxed">
        Hand-drawn SVG diagrams for your React app. The editor is about
        36&nbsp;KB gzip and the read-only renderer about 12&nbsp;KB, with React
        as a peer. A diagram is plain JSON that renders the same everywhere.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/docs"
          className="inline-flex items-center rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground"
        >
          Read the docs
        </Link>
        <Link
          href="/docs/getting-started"
          className="inline-flex items-center rounded-lg border px-4 py-2 text-sm font-medium"
        >
          Get started
        </Link>
        <Link
          href="/docs/changelog"
          className="inline-flex items-center rounded-lg border px-4 py-2 text-sm font-medium"
        >
          Changelog
        </Link>
      </div>
    </div>
  );
}
