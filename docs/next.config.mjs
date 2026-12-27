import { createMDX } from 'fumadocs-mdx/next';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  async redirects() {
    return [
      ['document-model', 'concepts/document'],
      ['react-utils', 'concepts/editor-and-renderer'],
      ['core', 'reference/core-api'],
      ['editor', 'reference/diagram-canvas'],
      ['renderer', 'reference/diagram-renderer'],
    ].map(([from, to]) => ({
      source: `/docs/${from}`,
      destination: `/docs/${to}`,
      permanent: true,
    }));
  },
};

export default withMDX(config);
