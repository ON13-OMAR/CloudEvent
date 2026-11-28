// Type a ticket code at the entrance, see who it belongs to and check them in.
import { useState } from 'react';
import { checkIn, findTicket } from '../../api/registrationsApi';
import { ActionMessage } from '../../components/Messages';
import useAction from '../../hooks/useAction';
import { formatDate } from '../../utils/format';

export default function TicketPage() {
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState(null);
  const search = useAction();
  const checkingIn = useAction();

  function handleSearch(e) {
    e.preventDefault();
    setTicket(null);
    search.run(
      () => findTicket(code.trim()),
      (response) => setTicket(response.data)
    );
  }

  function handleCheckIn() {
    checkingIn.run(
      () => checkIn(ticket._id),
      (response) => setTicket({ ...ticket, status: response.data.status })
    );
  }

  return (
    <>
      <h1>Find a ticket</h1>
      <form className="filters box" onSubmit={handleSearch}>
        <label>
          Ticket code
          <input
            required
            placeholder="CE-XXXXXXXX"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <button type="submit" disabled={search.busy}>
          Find
        </button>
      </form>
      {search.error && <p className="message error">{search.error}</p>}

      {ticket && (
        <section className="box">
          <h2>{ticket.ticketCode}</h2>
          <p>
            {ticket.user?.name} ({ticket.user?.email})
          </p>
          <p>
            {ticket.event.title}, {formatDate(ticket.event.date)}
          </p>
          <p>
            Status: <strong>{ticket.status}</strong>
          </p>
          {ticket.status === 'confirmed' && (
            <button type="button" disabled={checkingIn.busy} onClick={handleCheckIn}>
              Check in
            </button>
          )}
          <ActionMessage action={checkingIn} />
        </section>
      )}
    </>
  );
}
