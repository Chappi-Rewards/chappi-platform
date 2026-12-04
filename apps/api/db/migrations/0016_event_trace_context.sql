-- Trace propagation is separate from the existing service outboxes.
create table platform.event_trace_context (
  source_schema text not null check (length(source_schema) > 0),
  event_id uuid not null,
  traceparent text not null check (length(traceparent) > 0),
  tracestate text,
  primary key (source_schema, event_id)
);

grant select, insert, delete on platform.event_trace_context to chappi_api;
