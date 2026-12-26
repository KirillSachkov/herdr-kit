export function createRenderer(markdownIt) {
  // Replies are untrusted. Never load remote images just by opening a thread.
  const md = markdownIt({html:false, breaks:true, linkify:true}).disable("image");
  md.validateLink = url => /^https?:\/\//i.test(url);
  md.renderer.rules.link_open = (tokens,index,options,env,self) => {
    tokens[index].attrSet("target","_blank");
    tokens[index].attrSet("rel","noopener noreferrer");
    return self.renderToken(tokens,index,options);
  };
  return md;
}
