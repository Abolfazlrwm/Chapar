/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Optional Worker service binding example. No calls or writes, only explicit arguments.
export default {
  async fetch(request) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/execute') {
      return new Response(null, { status: 404 });
    }
    const { version, command, input } = await request.json();
    if (version !== 1 || command !== 'words' || typeof input !== 'string' || input.length > 500) {
      return new Response(null, { status: 400 });
    }
    const count = input.trim() ? input.trim().split(/\s+/u).length : 0;
    return Response.json({ text: `${count} words` });
  },
};
