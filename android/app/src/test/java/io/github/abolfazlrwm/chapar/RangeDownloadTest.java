/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
package io.github.abolfazlrwm.chapar;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.SocketPolicy;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class RangeDownloadTest {
    private final MockWebServer server = new MockWebServer();
    private final OkHttpClient client = new OkHttpClient();
    private final ByteArrayOutputStream saved = new ByteArrayOutputStream();
    private Request request;

    @Before public void start() throws IOException {
        server.start();
        request = new Request.Builder().url(server.url("/media/test")).build();
    }

    @After public void stop() throws IOException {
        server.shutdown();
    }

    private MockResponse part(String range, String body) {
        return new MockResponse().setResponseCode(206).setHeader("Content-Range", "bytes " + range).setBody(body);
    }

    // Declares eight bytes, sends four and closes cleanly: the same cut on every operating system.
    // (A disconnect in the middle of the body raced the client on Linux and sometimes delivered nothing.)
    private MockResponse cutAfterHalf() {
        return part("0-7/8", "abcd").setHeader("Content-Length", "8").setSocketPolicy(SocketPolicy.DISCONNECT_AT_END);
    }

    @Test public void resumesOnlyUnwrittenBytes() throws Exception {
        server.enqueue(cutAfterHalf());
        server.enqueue(part("4-7/8", "efgh"));
        RangeDownload.copy(client, request, saved, () -> true);
        assertEquals("abcdefgh", saved.toString("UTF-8"));
        assertEquals("bytes=0-", server.takeRequest().getHeader("Range"));
        assertEquals("bytes=4-", server.takeRequest().getHeader("Range"));
    }

    @Test public void neverAppendsAFullReplay() throws Exception {
        server.enqueue(cutAfterHalf());
        server.enqueue(new MockResponse().setBody("abcdefgh"));
        assertThrows(IOException.class, () -> RangeDownload.copy(client, request, saved, () -> true));
        assertEquals("abcd", saved.toString("UTF-8"));
    }

    @Test public void legacyResponseAndNoDiskRetries() throws Exception {
        server.enqueue(new MockResponse().setBody("legacy"));
        RangeDownload.copy(client, request, saved, () -> true);
        assertEquals("legacy", saved.toString("UTF-8"));
        server.enqueue(part("0-2/3", "abc"));
        OutputStream full = new OutputStream() {
            @Override public void write(int value) throws IOException { throw new IOException("Full"); }
        };
        assertThrows(IOException.class, () -> RangeDownload.copy(client, request, full, () -> true));
        assertEquals(2, server.getRequestCount());
    }

    @Test public void closedSessionMakesNoRequest() {
        assertThrows(IOException.class, () -> RangeDownload.copy(client, request, saved, () -> false));
        assertEquals(0, server.getRequestCount());
    }
}
