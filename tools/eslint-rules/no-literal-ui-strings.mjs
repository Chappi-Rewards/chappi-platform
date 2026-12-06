// Every word a user sees lives in a language pack. This rule fails the build when a
// component writes user-facing text directly: JSX text, or a literal in a text prop.
const TEXT_PROPS = new Set([
  'label',
  'title',
  'placeholder',
  'alt',
  'aria-label',
  'accessibilityLabel',
  'accessibilityHint',
  'text',
  'heading',
  'message',
  'description',
]);
const HAS_LETTER = /\p{L}/u;

function literalText(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string')
    return node.value;
  if (node.type === 'TemplateLiteral')
    return node.quasis.map((q) => q.value.cooked ?? '').join('');
  return null;
}

function propName(attribute) {
  const name = attribute.name;
  return name.type === 'JSXNamespacedName'
    ? `${name.namespace.name}:${name.name.name}`
    : name.name;
}

const rule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require user-facing text to come from a language pack',
    },
    schema: [],
    messages: {
      literal:
        'User-facing text "{{text}}" must come from a language pack, not the component.',
    },
  },
  create(context) {
    function report(node, text) {
      context.report({
        node,
        messageId: 'literal',
        data: { text: text.trim().slice(0, 40) },
      });
    }
    return {
      JSXText(node) {
        if (HAS_LETTER.test(node.value)) report(node, node.value);
      },
      JSXAttribute(node) {
        if (!TEXT_PROPS.has(propName(node)) || !node.value) return;
        const value =
          node.value.type === 'JSXExpressionContainer'
            ? node.value.expression
            : node.value;
        const text = literalText(value);
        if (text !== null && HAS_LETTER.test(text)) report(node.value, text);
      },
      JSXExpressionContainer(node) {
        if (
          node.parent.type !== 'JSXElement' &&
          node.parent.type !== 'JSXFragment'
        )
          return;
        const text = literalText(node.expression);
        if (text !== null && HAS_LETTER.test(text)) report(node, text);
      },
    };
  },
};

export default { rules: { 'no-literal-ui-strings': rule } };
