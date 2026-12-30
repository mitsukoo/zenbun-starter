// Bound only to the Pages Function. No client-facing hostname or trigger.
export default {
  async fetch(request, env) {
    const key = request.headers.get('x-visitor')
    if (!key || key.length>64) return new Response(null,{status:403})
    const {success} = await env.TRAFFIC.limit({key})
    return new Response(null,{status:success?204:429})
  }
}
