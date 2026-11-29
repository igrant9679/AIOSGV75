# Daedalus panel for the Claude app

Shows Daedalus (this repository's app, running on this machine at 127.0.0.1:3000) beside the chat in the
Claude desktop app: what the fleet is running, what waits on the owner with its buttons, what did not finish,
and Yes / No buttons for changes Claude proposed. It also brings a small MCP server (mcp/server.mjs) with two tools, `ask` and `status`, so Claude can ask
Daedalus things in plain words; a change it proposes runs only when the owner presses Yes in the panel.

Installed per machine from Fleet, Setup in Daedalus (it runs `claude plugin marketplace add` on this folder's
parent and `claude plugin install daedalus@daedalus-local`). Everything it calls is this machine's own
Daedalus; nothing leaves the machine.
