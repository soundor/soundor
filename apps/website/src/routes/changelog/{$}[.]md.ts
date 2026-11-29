import { createFileRoute } from '@tanstack/react-router';

import { serveLlms } from '@/lib/llms';

export const Route = createFileRoute('/changelog/{$}.md')({
  server: {
    handlers: {
      GET: serveLlms,
    },
  },
});
