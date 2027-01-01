import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

// A note's text. react-markdown builds React elements: HTML in the text is shown as
// text, and links other than http(s), mail and relative ones lose their address.
export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown text-gray-800 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Links out of the app must not replace it; footnotes stay on the page
          a: ({ node, href, ...props }) => (href?.startsWith('#')
            ? <a href={href} {...props} />
            : <a href={href} {...props} target="_blank" rel="noopener noreferrer" />),
          // The site's CSP blocks images from elsewhere: link to them instead
          img: ({ src, alt }) => <a href={src} target="_blank" rel="noopener noreferrer">{alt || 'Image'}</a>,
          table: ({ node, ...props }) => <div className="overflow-x-auto"><table {...props} /></div>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
