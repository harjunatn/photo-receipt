// Pembayaran paket langganan booth: membuat QRIS sebuah pesanan dan memeriksa apakah sudah lunas.
// Dipanggil dari dashboard oleh akun yang sudah masuk.
import { readEnv } from '../_shared/handlers.ts';
import { serveJson } from '../_shared/http.ts';
import { handleSubscription } from '../_shared/subscription.ts';

Deno.serve((request) => serveJson(request, (input, bearer) => handleSubscription(input, bearer, readEnv((name) => Deno.env.get(name)))));
