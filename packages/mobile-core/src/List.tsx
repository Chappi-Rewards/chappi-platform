import type { ReactElement } from 'react';
import {
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { StateView, type Status } from './StateView.js';
import { color, space } from './theme.js';

// Tuned for a 2 GB Android phone: few rows rendered at once, small batches, and rows
// outside the screen detached from the view tree.
export const LIST_TUNING = {
  initialNumToRender: 10,
  maxToRenderPerBatch: 8,
  windowSize: 5,
  updateCellsBatchingPeriod: 50,
} as const;

export interface ListProps<Item> {
  data: Item[];
  keyOf: (item: Item) => string;
  renderItem: (item: Item, index: number) => ReactElement;
  itemHeight?: number;
  status?: Status;
  onRetry?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  onEndReached?: () => void;
}

export function List<Item>(props: ListProps<Item>) {
  const {
    data,
    keyOf,
    renderItem,
    itemHeight,
    status = 'ready',
    onRetry,
    onRefresh,
    refreshing = false,
  } = props;
  const shown: Status =
    status === 'ready' && data.length === 0 ? 'empty' : status;
  if (shown !== 'ready') return <StateView status={shown} onRetry={onRetry} />;
  return (
    <FlatList
      data={data}
      keyExtractor={keyOf}
      renderItem={({ item, index }) => renderItem(item, index)}
      ItemSeparatorComponent={Separator}
      getItemLayout={
        itemHeight
          ? (_, index) => ({
              length: itemHeight + 1,
              offset: (itemHeight + 1) * index,
              index,
            })
          : undefined
      }
      removeClippedSubviews={Platform.OS === 'android'}
      onEndReached={props.onEndReached}
      onEndReachedThreshold={0.5}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[color.blue]}
          />
        ) : undefined
      }
      contentContainerStyle={styles.content}
      {...LIST_TUNING}
    />
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  content: { paddingBottom: space[8] },
  separator: { height: 1, backgroundColor: color.line },
});
