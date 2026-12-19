import { buildInitialLayout, type ProductHomeLayoutInput } from "./layout.js";
import type { ProductHomeResult, RepoHost } from "./types.js";

export async function createProductHome(
  host: RepoHost,
  opts: { owner: string } & ProductHomeLayoutInput,
): Promise<ProductHomeResult> {
  const { url } = await host.createRepo({
    owner: opts.owner,
    name: opts.productId,
    private: true,
    description: `Product home for ${opts.clientName} (${opts.productId}), mold ${opts.mold.version}`,
  });

  const files = buildInitialLayout(opts);
  const { commitShas } = await host.pushFiles({
    owner: opts.owner,
    name: opts.productId,
    branch: "main",
    message: `Initial product home at mold ${opts.mold.version}`,
    files,
  });

  return { url, commitShas };
}
