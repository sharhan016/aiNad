export const flightSearchFixture = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>aiNad Flight Search Fixture</title></head>
  <body>
    <main data-ainad="flight-search">
      <h1>Flight search</h1>
      <form id="search-form">
        <label>Origin <input name="origin" aria-label="Origin" autocomplete="off"></label>
        <label>Destination <input name="destination" aria-label="Destination" autocomplete="off"></label>
        <label>Departure date <input name="departure" aria-label="Departure date" type="date"></label>
        <button type="submit">Search flights</button>
      </form>
      <section id="results" aria-live="polite"></section>
    </main>
    <script>
      document.querySelector('#search-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const origin = document.querySelector('[name=origin]').value;
        const destination = document.querySelector('[name=destination]').value;
        const date = document.querySelector('[name=departure]').value;
        document.querySelector('#results').innerHTML =
          '<article data-flight-result data-airline="Air Arabia Abu Dhabi" data-flight-number="3L 204"' +
          ' data-departure="' + origin + ' ' + date + ' 09:10" data-arrival="' + destination + ' ' + date + ' 11:45"' +
          ' data-price="520" data-currency="AED">Example flight result</article>';
      });
    </script>
  </body>
</html>`;
