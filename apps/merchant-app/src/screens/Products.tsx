import { useEffect, useState } from 'react';
import { CATALOGUE_REVIEW_HOURS } from '../../../../packages/config/params.js';
import { formatNaira } from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Field,
  StateView,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { koboToTyped } from '../money.js';
import type {
  NewProduct,
  Offer,
  Product,
  ProductProblem,
  Products,
} from '../products.js';
import { Body, Row, Screen, TextLink } from '../ui.js';

const PROBLEM = {
  invalid_price: 'merchant.product.invalidPrice',
  invalid_stock: 'merchant.product.invalidStock',
  missing_details: 'merchant.new.missingDetails',
  barcode_taken: 'merchant.new.barcodeTaken',
  error: 'state.error',
} as const;

const fullName = (p: Product) => `${p.brand} ${p.name} ${p.size}`;

export function ProductsScreen({
  products,
  onOpen,
  onAdd,
}: {
  products: Products;
  onOpen: (offer: Offer) => void;
  onAdd: () => void;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await products.offers(search);
    setFailed(!found);
    setOffers(found);
  };
  useEffect(() => {
    void load();
  }, [search]);
  return (
    <Screen
      title={t('merchant.products.title')}
      footer={
        <Button label={t('merchant.products.add')} onPress={onAdd} fullWidth />
      }
    >
      <Field
        label={t('merchant.till.search')}
        value={search}
        onChange={setSearch}
      />
      {!offers ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : offers.length === 0 ? (
        <StateView status="empty" />
      ) : (
        offers.map((o) => (
          <Row
            key={o.product.id}
            title={fullName(o.product)}
            detail={
              o.hidden
                ? t('merchant.products.hidden')
                : o.product.status === 'in_review'
                  ? t('merchant.products.inReview')
                  : t('merchant.till.priceStock', {
                      price: formatNaira(o.priceKobo),
                      count: o.stock,
                    })
            }
            onPress={() => onOpen(o)}
          />
        ))
      )}
    </Screen>
  );
}

// Price and stock for one product, already sold or about to be added.
export function ProductEdit({
  products,
  product,
  offer,
  onSaved,
}: {
  products: Products;
  product: Product;
  offer: Offer | null;
  onSaved: () => void;
}) {
  const t = useT();
  const [price, setPrice] = useState(offer ? koboToTyped(offer.priceKobo) : '');
  const [stock, setStock] = useState(offer ? String(offer.stock) : '');
  const [problem, setProblem] = useState<ProductProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const result = await products.save(product.id, price, stock);
    setBusy(false);
    if (typeof result === 'string') setProblem(result);
    else onSaved();
  };
  return (
    <Screen
      title={fullName(product)}
      footer={
        <Button
          label={t('merchant.product.save')}
          onPress={save}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Field
        label={t('merchant.product.price')}
        value={price}
        onChange={setPrice}
        keyboard="decimal-pad"
        error={
          problem === 'invalid_price' ? t(PROBLEM.invalid_price) : undefined
        }
      />
      <Field
        label={t('merchant.product.stock')}
        value={stock}
        onChange={setStock}
        keyboard="number-pad"
        error={
          problem === 'invalid_stock'
            ? t(PROBLEM.invalid_stock)
            : problem === 'error'
              ? t(PROBLEM.error)
              : undefined
        }
      />
    </Screen>
  );
}

export function AddProduct({
  products,
  onPick,
  onNew,
}: {
  products: Products;
  onPick: (product: Product) => void;
  onNew: () => void;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<Product[] | null>([]);
  useEffect(() => {
    let current = true;
    void products.catalogue(search).then((items) => current && setFound(items));
    return () => {
      current = false;
    };
  }, [search]);
  return (
    <Screen
      title={t('merchant.add.title')}
      footer={<TextLink label={t('merchant.add.missing')} onPress={onNew} />}
    >
      <Field
        label={t('merchant.add.search')}
        value={search}
        onChange={setSearch}
      />
      {!found ? (
        <StateView status="error" />
      ) : (
        found.map((p) => (
          <Row
            key={p.id}
            title={fullName(p)}
            detail={p.category}
            note={t('merchant.add.short')}
            label={t('merchant.add.add', { product: fullName(p) })}
            onPress={() => onPick(p)}
          />
        ))
      )}
    </Screen>
  );
}

export function NewProductForm({
  products,
  onSent,
}: {
  products: Products;
  onSent: (name: string) => void;
}) {
  const t = useT();
  const [input, setInput] = useState<NewProduct>({
    brand: '',
    name: '',
    size: '',
    category: '',
    barcode: '',
  });
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [problem, setProblem] = useState<ProductProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof NewProduct) => (value: string) =>
    setInput({ ...input, [key]: value });
  const send = async () => {
    setBusy(true);
    const result = await products.submit(input, price, stock);
    setBusy(false);
    if (typeof result === 'string') setProblem(result);
    else onSent(`${input.name.trim()} ${input.size.trim()}`);
  };
  return (
    <Screen
      title={t('merchant.new.title')}
      footer={
        <Button
          label={t('merchant.new.send')}
          onPress={send}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Field
        label={t('merchant.new.brand')}
        value={input.brand}
        onChange={set('brand')}
      />
      <Field
        label={t('merchant.new.name')}
        value={input.name}
        onChange={set('name')}
      />
      <Field
        label={t('merchant.new.size')}
        value={input.size}
        onChange={set('size')}
      />
      <Field
        label={t('merchant.new.category')}
        value={input.category}
        onChange={set('category')}
      />
      <Field
        label={t('merchant.new.barcode')}
        value={input.barcode}
        onChange={set('barcode')}
        keyboard="number-pad"
        optional
      />
      <Field
        label={t('merchant.product.price')}
        value={price}
        onChange={setPrice}
        keyboard="decimal-pad"
      />
      <Field
        label={t('merchant.product.stock')}
        value={stock}
        onChange={setStock}
        keyboard="number-pad"
      />
      {problem ? <Body>{t(PROBLEM[problem])}</Body> : null}
      <Body muted>
        {t('merchant.new.note', { hours: CATALOGUE_REVIEW_HOURS })}
      </Body>
    </Screen>
  );
}
