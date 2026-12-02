-- =========================================================
-- Eventra — Online Event Management System
-- Supabase Postgres Schema + Atomic Booking/Refund RPCs
-- Paste this into Supabase Dashboard -> SQL Editor -> Run
-- =========================================================

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  venue TEXT NOT NULL,
  organizer TEXT NOT NULL,
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  capacity INTEGER NOT NULL CHECK (capacity >= 1),
  seats_left INTEGER NOT NULL CHECK (seats_left >= 0),
  image_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bookings (
  ticket_id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  refund_id TEXT,
  event_id TEXT NOT NULL,
  event_title TEXT NOT NULL,
  event_date TEXT NOT NULL,
  event_time TEXT NOT NULL,
  event_venue TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  user_email TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  unit_price NUMERIC(10, 2) NOT NULL,
  total_paid NUMERIC(10, 2) NOT NULL,
  payment_method TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Confirmed', 'Refunded')),
  issued_at TEXT NOT NULL,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security (only backend service_role/secret key accesses tables)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

-- Atomic Booking Function (FR3, FR4, NFR3, NFR5)
CREATE OR REPLACE FUNCTION public.book_event_tickets(
  p_ticket_id TEXT,
  p_transaction_id TEXT,
  p_event_id TEXT,
  p_user_id TEXT,
  p_user_name TEXT,
  p_user_email TEXT,
  p_quantity INTEGER,
  p_payment_method TEXT,
  p_issued_at TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ev public.events%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_total NUMERIC(10, 2);
BEGIN
  IF p_quantity < 1 OR p_quantity > 5 THEN
    RAISE EXCEPTION 'INVALID_QUANTITY';
  END IF;

  SELECT * INTO v_ev FROM public.events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_ev.seats_left < p_quantity THEN
    RAISE EXCEPTION 'INSUFFICIENT_SEATS';
  END IF;

  UPDATE public.events
  SET seats_left = seats_left - p_quantity
  WHERE id = p_event_id
  RETURNING * INTO v_ev;

  v_total := v_ev.price * p_quantity;

  INSERT INTO public.bookings (
    ticket_id, transaction_id, refund_id, event_id, event_title, event_date, event_time,
    event_venue, user_id, user_name, user_email, quantity, unit_price, total_paid,
    payment_method, status, issued_at, cancel_reason
  ) VALUES (
    p_ticket_id, p_transaction_id, NULL, v_ev.id, v_ev.title, v_ev.date, v_ev.time,
    v_ev.venue, p_user_id, p_user_name, p_user_email, p_quantity, v_ev.price, v_total,
    p_payment_method, 'Confirmed', p_issued_at, NULL
  )
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object(
    'booking', to_jsonb(v_booking),
    'event', to_jsonb(v_ev)
  );
END;
$$;

-- Atomic Cancellation & Refund Function (FR5, NFR3)
CREATE OR REPLACE FUNCTION public.cancel_event_booking(
  p_ticket_id TEXT,
  p_refund_id TEXT,
  p_user_id TEXT,
  p_is_admin BOOLEAN,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_booking FROM public.bookings WHERE ticket_id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND';
  END IF;

  IF v_booking.user_id <> p_user_id AND NOT p_is_admin THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_booking.status <> 'Confirmed' THEN
    RAISE EXCEPTION 'ALREADY_REFUNDED';
  END IF;

  UPDATE public.bookings
  SET status = 'Refunded',
      refund_id = p_refund_id,
      cancel_reason = p_reason
  WHERE ticket_id = p_ticket_id
  RETURNING * INTO v_booking;

  UPDATE public.events
  SET seats_left = LEAST(capacity, seats_left + v_booking.quantity)
  WHERE id = v_booking.event_id;

  RETURN jsonb_build_object('booking', to_jsonb(v_booking));
END;
$$;

-- Explicit permissions for backend service_role/secret key (since auto-grant was disabled)
REVOKE ALL ON TABLE public.users, public.events, public.bookings FROM anon, authenticated;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.users, public.events, public.bookings TO service_role;
GRANT EXECUTE ON FUNCTION public.book_event_tickets(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_event_booking(TEXT, TEXT, TEXT, BOOLEAN, TEXT) TO service_role;
