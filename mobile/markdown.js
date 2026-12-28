export function createRenderer(markdownIt) {
  // Replies are untrusted. Only the connector can authorize a local image.
  const md = markdownIt({html:false, breaks:true, linkify:true});
  const web=url=>/^https?:\/\//i.test(url);
  const local=(url,env)=>env.pictures?.find(p=>p.link && md.normalizeLink(p.link)===url);
  md.validateLink = url => web(url) || /^(?![a-z][\w+.-]*:|\/\/).+\.(?:png|jpe?g|gif|webp|avif)$/i.test(url);
  md.renderer.rules.image = (tokens,index,options,env,self) => {
    const t=tokens[index], url=t.attrGet("src"), p=local(url,env);
    const alt=md.utils.escapeHtml(self.renderInlineAsText(t.children,options,env));
    if (p) return '<span data-picture="'+md.utils.escapeHtml(p.key)+'">'+alt+'</span>';
    return web(url)?'<a href="'+md.utils.escapeHtml(url)+'" target="_blank" rel="noopener noreferrer">'+(alt||md.utils.escapeHtml(url))+'</a>':alt;
  };
  md.renderer.rules.link_open = (tokens,index,options,env,self) => {
    const t=tokens[index], url=t.attrGet("href");
    if (!web(url)) {
      const p=local(url,env);
      return p?'<a data-local="'+md.utils.escapeHtml(p.key)+'" href="#">':"<a>";
    }
    t.attrSet("target","_blank");
    t.attrSet("rel","noopener noreferrer");
    return self.renderToken(tokens,index,options);
  };
  return md;
}
