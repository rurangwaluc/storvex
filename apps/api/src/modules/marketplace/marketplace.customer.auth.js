const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const prisma = require("../../config/database");
const {
  MARKET_REGISTRY,
  requireMarket,
} = require("../../config/markets");
const {
  normalizePhone: normalizeMarketPhone,
} = require("../../lib/phone/marketPhone");
const { getClientIp } = require("../../lib/security/clientIp");
const {
  loginProtection,
  sendLoginProtectionError,
} = require("../../lib/security/loginProtection");

const CUSTOMER_SESSION_DAYS = 30;

function cleanString(value, maxLength = 500) {
  const text = String(value || "").trim();

  if (!text) return null;

  return text.slice(0, maxLength);
}

function normalizeEmail(value) {
  const email = cleanString(value, 320);

  return email ? email.toLowerCase() : null;
}

function normalizeCountryCode(value) {
  return String(value || "").trim().toUpperCase();
}

function enabledMarketplaceMarkets() {
  return Object.values(MARKET_REGISTRY).filter(
    (market) => market.capabilities.marketplaceEnabled,
  );
}

function resolveCustomerMarket(countryCode) {
  const requested = normalizeCountryCode(countryCode);

  if (requested) {
    const market = requireMarket(requested);

    if (!market.capabilities.marketplaceEnabled) {
      const error = new Error(
        "Storvex Marketplace is not yet available in this country.",
      );
      error.status = 400;
      error.code = "MARKETPLACE_CUSTOMER_COUNTRY_UNAVAILABLE";
      throw error;
    }

    return market;
  }

  const enabled = enabledMarketplaceMarkets();

  if (enabled.length === 1) {
    return enabled[0];
  }

  const error = new Error("Choose your country.");
  error.status = 400;
  error.code = "MARKETPLACE_CUSTOMER_COUNTRY_REQUIRED";
  throw error;
}

function marketHasReviewedPhonePolicy(market) {
  return Boolean(
    Number.isInteger(market?.phone?.nationalLength) &&
      market.phone.nationalLength > 0 &&
      Array.isArray(market?.phone?.nationalPrefixes) &&
      market.phone.nationalPrefixes.length > 0,
  );
}

function normalizeCustomerPhone(value, market) {
  const phone = cleanString(value, 40);

  if (!phone) return null;

  if (!marketHasReviewedPhonePolicy(market)) {
    return phone;
  }

  const normalized = normalizeMarketPhone({
    countryCode: market.countryCode,
    input: phone,
  });

  if (normalized) {
    return normalized;
  }

  const error = new Error(
    `Enter a valid phone number for ${market.countryName}.`,
  );
  error.status = 400;
  error.code = "MARKETPLACE_CUSTOMER_PHONE_INVALID";
  throw error;
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ""));
}

function passwordProblems(value) {
  const password = String(value || "");
  const problems = [];

  if (password.length < 8) {
    problems.push("Use at least 8 characters.");
  }

  if (!/[a-z]/.test(password)) {
    problems.push("Add a lowercase letter.");
  }

  if (!/[A-Z]/.test(password)) {
    problems.push("Add an uppercase letter.");
  }

  if (!/[0-9]/.test(password)) {
    problems.push("Add a number.");
  }

  if (!/[^A-Za-z0-9]/.test(password)) {
    problems.push("Add a symbol.");
  }

  return problems;
}

function getUserAgent(req) {
  return req.headers["user-agent"]
    ? String(req.headers["user-agent"])
    : null;
}

function customerJwtSecret() {
  const secret =
    process.env.MARKETPLACE_CUSTOMER_JWT_SECRET ||
    process.env.JWT_SECRET;

  if (!secret) {
    const error = new Error(
      "Marketplace customer authentication is not configured.",
    );

    error.status = 500;
    error.code = "MARKETPLACE_CUSTOMER_JWT_SECRET_MISSING";

    throw error;
  }

  return secret;
}

function customerSessionExpiry() {
  return new Date(
    Date.now() +
      CUSTOMER_SESSION_DAYS *
        24 *
        60 *
        60 *
        1000,
  );
}

function signCustomerToken(customer, tokenId) {
  return jwt.sign(
    {
      customerId: customer.id,
      tokenId,
      scope: "MARKETPLACE_CUSTOMER",
    },
    customerJwtSecret(),
    {
      expiresIn: `${CUSTOMER_SESSION_DAYS}d`,
    },
  );
}

function publicCustomer(customer) {
  return {
    id: customer.id,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    countryCode: customer.countryCode,
    status: customer.status,
    emailVerified: Boolean(
      customer.emailVerifiedAt,
    ),
    phoneVerified: Boolean(
      customer.phoneVerifiedAt,
    ),
    createdAt: customer.createdAt,
  };
}

async function createCustomerSession(
  req,
  customer,
) {
  const tokenId = crypto.randomUUID();
  const expiresAt = customerSessionExpiry();

  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${"BA06_V1:"+customer.id},0))) x`;
    const current=await tx.marketplaceCustomer.findUnique({where:{id:customer.id}});
    if(!current || current.status!=="ACTIVE" || current.email!==customer.email || current.passwordHash!==customer.passwordHash || current.phone!==customer.phone) throw new Error("Account changed; sign in again.");
    await tx.marketplaceCustomerSession.create({
    data: {
      customerId: customer.id,
      tokenId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      expiresAt,
      isRevoked: false,
      lastSeenAt: new Date(),
    },
  });
  });

  return {
    token: signCustomerToken(
      customer,
      tokenId,
    ),
    expiresAt,
  };
}

async function registerCustomer(req, res) {
  try {
    const body = req.body || {};

    const name = cleanString(
      body.name,
      160,
    );

    const email = normalizeEmail(
      body.email,
    );

    const customerMarket =
      resolveCustomerMarket(body.countryCode);

    const phone = normalizeCustomerPhone(
      body.phone,
      customerMarket,
    );

    const password = String(
      body.password || "",
    );

    if (!name) {
      return res.status(400).json({
        message: "Enter your name.",
        code: "MARKETPLACE_CUSTOMER_NAME_REQUIRED",
      });
    }

    if (!email || !validEmail(email)) {
      return res.status(400).json({
        message: "Enter a valid email address.",
        code: "MARKETPLACE_CUSTOMER_EMAIL_REQUIRED",
      });
    }

    const problems =
      passwordProblems(password);

    if (problems.length) {
      return res.status(400).json({
        message:
          "Choose a stronger password.",
        code: "MARKETPLACE_CUSTOMER_PASSWORD_WEAK",
        details: {
          problems,
        },
      });
    }

    const existing =
      await prisma.marketplaceCustomer.findFirst({
        where: {
          OR: [
            {
              email,
            },
            ...(phone
              ? [
                  {
                    phone,
                  },
                ]
              : []),
          ],
        },
        select: {
          id: true,
          email: true,
          phone: true,
        },
      });

    if (existing) {
      const emailUsed =
        existing.email === email;

      return res.status(409).json({
        message: emailUsed
          ? "An account already uses this email address."
          : "An account already uses this phone number.",
        code: emailUsed
          ? "MARKETPLACE_CUSTOMER_EMAIL_EXISTS"
          : "MARKETPLACE_CUSTOMER_PHONE_EXISTS",
      });
    }

    const passwordHash =
      await bcrypt.hash(
        password,
        12,
      );

    const customer =
      await prisma.marketplaceCustomer.create({
        data: {
          name,
          email,
          phone,
          countryCode: customerMarket.countryCode,
          passwordHash,
          status: "ACTIVE",
        },
      });

    return res.status(201).json({
      message:
        "Account created. Sign in to continue.",
      customer:
        publicCustomer(customer),
    });
  } catch (error) {
    if (error?.code === "P2002") {
      return res.status(409).json({
        message:
          "An account already uses these details.",
        code: "MARKETPLACE_CUSTOMER_ALREADY_EXISTS",
      });
    }

    console.error(
      "Marketplace customer register error:",
      error,
    );

    return res
      .status(error.status || 500)
      .json({
        message:
          error.message ||
          "We could not create your account.",
        code:
          error.code ||
          "MARKETPLACE_CUSTOMER_REGISTER_FAILED",
      });
  }
}

async function loginCustomer(req, res) {
  let reservation = null;
  try {
    const email = normalizeEmail(
      req.body?.email,
    );

    const password = String(
      req.body?.password || "",
    );
    const protection = {
      namespace: "marketplace-customer",
      identifier: email,
      ip: getClientIp(req),
    };
    reservation = await loginProtection.begin(protection);

    if (!email || !password) {
      await loginProtection.cancelled(reservation);
      reservation = null;
      return res.status(400).json({
        message:
          "Enter your email and password.",
        code: "MARKETPLACE_CUSTOMER_LOGIN_REQUIRED",
      });
    }

    const customer =
      await prisma.marketplaceCustomer.findUnique({
        where: {
          email,
        },
      });

    if (!customer) {
      await loginProtection.failed(reservation);
      return res.status(401).json({
        message:
          "The email or password is incorrect.",
        code: "MARKETPLACE_CUSTOMER_CREDENTIALS_INVALID",
      });
    }

    if (
      customer.status !== "ACTIVE"
    ) {
      await loginProtection.failed(reservation);
      return res.status(401).json({
        message:
          "The email or password is incorrect.",
        code: "MARKETPLACE_CUSTOMER_CREDENTIALS_INVALID",
      });
    }

    const passwordMatches =
      await bcrypt.compare(
        password,
        customer.passwordHash,
      );

    if (!passwordMatches) {
      await loginProtection.failed(reservation);
      return res.status(401).json({
        message:
          "The email or password is incorrect.",
        code: "MARKETPLACE_CUSTOMER_CREDENTIALS_INVALID",
      });
    }

    const updatedCustomer =
      await prisma.marketplaceCustomer.update({
        where: {
          id: customer.id,
        },
        data: {
          lastLoginAt: new Date(),
        },
      });

    const session =
      await createCustomerSession(
        req,
        updatedCustomer,
      );
    await loginProtection.succeeded(reservation);
    reservation = null;

    return res.json({
      message: "Signed in.",
      token: session.token,
      expiresAt: session.expiresAt,
      customer:
        publicCustomer(
          updatedCustomer,
        ),
    });
  } catch (error) {
    if (reservation) {
      try {
        await loginProtection.cancelled(reservation);
      } catch (rollbackError) {
        error = rollbackError;
      }
    }
    if (sendLoginProtectionError(res, error)) return;
    console.error(
      "Marketplace customer login error:",
      error,
    );

    return res
      .status(error.status || 500)
      .json({
        message:
          error.message ||
          "We could not sign you in.",
        code:
          error.code ||
          "MARKETPLACE_CUSTOMER_LOGIN_FAILED",
      });
  }
}

async function logoutCustomer(req, res) {
  try {
    await prisma.marketplaceCustomerSession.updateMany({
      where: {
        customerId:
          req.marketplaceCustomer.id,
        tokenId:
          req.marketplaceCustomerSession.tokenId,
        isRevoked: false,
      },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
      },
    });

    return res.json({
      message: "Signed out.",
    });
  } catch (error) {
    console.error(
      "Marketplace customer logout error:",
      error,
    );

    return res.status(500).json({
      message:
        "We could not sign you out.",
      code: "MARKETPLACE_CUSTOMER_LOGOUT_FAILED",
    });
  }
}

async function getCurrentCustomer(
  req,
  res,
) {
  return res.json({
    customer: publicCustomer(
      req.marketplaceCustomer,
    ),
  });
}

async function updateCustomerDetails(
  req,
  res,
) {
  try {
    const name = cleanString(
      req.body?.name,
      160,
    );

    const customerMarket =
      resolveCustomerMarket(
        req.body?.countryCode ||
          req.marketplaceCustomer.countryCode,
      );

    const phone = normalizeCustomerPhone(
      req.body?.phone,
      customerMarket,
    );

    if (!name) {
      return res.status(400).json({
        message: "Enter your full name.",
        code:
          "MARKETPLACE_CUSTOMER_NAME_REQUIRED",
      });
    }

    if (phone) {
      const phoneOwner =
        await prisma.marketplaceCustomer.findFirst({
          where: {
            phone,
            id: {
              not:
                req.marketplaceCustomer.id,
            },
          },
          select: {
            id: true,
          },
        });

      if (phoneOwner) {
        return res.status(409).json({
          message:
            "Another account already uses this phone number.",
          code:
            "MARKETPLACE_CUSTOMER_PHONE_EXISTS",
        });
      }
    }

    const previous = req.marketplaceCustomer;
    const changedContact = phone !== previous.phone || customerMarket.countryCode !== previous.countryCode;
    if (changedContact && previous.phoneVerifiedAt) {
      return res.status(409).json({message: "Changing a verified phone requires verification of the new number.", code: "MARKETPLACE_CUSTOMER_PHONE_REVERIFICATION_REQUIRED"});
    }
    const customer = await prisma.$transaction(async (tx) => {
      const result = await tx.marketplaceCustomer.updateMany({
        where: {id: previous.id, status: "ACTIVE", phone: previous.phone, countryCode: previous.countryCode, phoneVerifiedAt: previous.phoneVerifiedAt},
        data: {name, phone, countryCode: customerMarket.countryCode, ...(changedContact ? {phoneVerifiedAt: null} : {})},
      });
      if (result.count !== 1) return null;
      return tx.marketplaceCustomer.findUnique({where: {id: previous.id}});
    });
    if (!customer) return res.status(409).json({message: "Your account changed. Refresh and try again.", code: "MARKETPLACE_CUSTOMER_PROFILE_CONFLICT"});

    return res.json({
      message:
        "Your account details were updated.",
      customer:
        publicCustomer(customer),
    });
  } catch (error) {
    if (error?.code === "P2002") {
      return res.status(409).json({
        message:
          "Another account already uses this phone number.",
        code:
          "MARKETPLACE_CUSTOMER_PHONE_EXISTS",
      });
    }

    console.error(
      "Marketplace customer details update error:",
      error,
    );

    return res.status(500).json({
      message:
        "We could not update your account details.",
      code:
        "MARKETPLACE_CUSTOMER_UPDATE_FAILED",
    });
  }
}

async function changeCustomerPassword(
  req,
  res,
) {
  try {
    const currentPassword =
      String(
        req.body?.currentPassword ||
          "",
      );

    const newPassword =
      String(
        req.body?.newPassword ||
          "",
      );

    if (
      !currentPassword ||
      !newPassword
    ) {
      return res.status(400).json({
        message:
          "Enter your current password and new password.",
        code:
          "MARKETPLACE_CUSTOMER_PASSWORDS_REQUIRED",
      });
    }

    const customer =
      await prisma.marketplaceCustomer.findUnique({
        where: {
          id:
            req.marketplaceCustomer.id,
        },
      });

    if (!customer) {
      return res.status(404).json({
        message:
          "Your account could not be found.",
        code:
          "MARKETPLACE_CUSTOMER_NOT_FOUND",
      });
    }

    const currentMatches =
      await bcrypt.compare(
        currentPassword,
        customer.passwordHash,
      );

    if (!currentMatches) {
      return res.status(400).json({
        message:
          "Your current password is incorrect.",
        code:
          "MARKETPLACE_CUSTOMER_CURRENT_PASSWORD_INVALID",
      });
    }

    if (
      currentPassword ===
      newPassword
    ) {
      return res.status(400).json({
        message:
          "Choose a different new password.",
        code:
          "MARKETPLACE_CUSTOMER_PASSWORD_UNCHANGED",
      });
    }

    const problems =
      passwordProblems(
        newPassword,
      );

    if (problems.length) {
      return res.status(400).json({
        message:
          "Choose a stronger new password.",
        code:
          "MARKETPLACE_CUSTOMER_PASSWORD_WEAK",
        details: {
          problems,
        },
      });
    }

    const passwordHash =
      await bcrypt.hash(
        newPassword,
        12,
      );

    await prisma.$transaction([
      prisma.marketplaceCustomer.update({
        where: {
          id: customer.id,
        },
        data: {
          passwordHash,
        },
      }),
      prisma.marketplaceCustomerSession.updateMany({
        where: {
          customerId:
            customer.id,
          tokenId: {
            not:
              req.marketplaceCustomerSession
                .tokenId,
          },
          isRevoked: false,
        },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
        },
      }),
    ]);

    return res.json({
      message:
        "Your password was changed.",
    });
  } catch (error) {
    console.error(
      "Marketplace customer password change error:",
      error,
    );

    return res.status(500).json({
      message:
        "We could not change your password.",
      code:
        "MARKETPLACE_CUSTOMER_PASSWORD_CHANGE_FAILED",
    });
  }
}

const CUSTOMER_ORDER_STATUS_LABELS =
  Object.freeze({
    REQUESTED: "Waiting for store",
    CONFIRMED: "Confirmed",
    PREPARING: "Preparing",
    READY_FOR_PICKUP:
      "Ready for pickup",
    OUT_FOR_DELIVERY:
      "Out for delivery",
    COMPLETED: "Completed",
    REJECTED:
      "Not accepted by store",
    CANCELLED: "Cancelled",
    DELIVERY_FAILED:
      "Delivery needs attention",
  });

function publicCustomerOrder(order) {
  const sellerCountryCode =
    normalizeCountryCode(
      order.sellerCountryCode,
    );

  const sellerMarket =
    sellerCountryCode
      ? MARKET_REGISTRY[
          sellerCountryCode
        ] || null
      : null;

  return {
    id: order.id,
    orderNumber: order.requestNumber,
    trackingToken: order.trackingToken,
    status: order.status,
    statusLabel:
      CUSTOMER_ORDER_STATUS_LABELS[
        order.status
      ] || "Order update",
    storeName:
      order.sellerNameSnapshot,
    fulfilmentMethod:
      order.fulfilmentMethod,

    market: {
      countryCode:
        sellerCountryCode || null,
      timezone:
        cleanString(
          order.sellerTimezone,
          100,
        ) ||
        sellerMarket?.defaultTimezone ||
        null,
      locale:
        sellerMarket?.locale || null,
    },

    currency: order.currency,
    total: Math.max(
      0,
      Number(order.total || 0),
    ),
    placedAt:
      order.submittedAt ||
      order.createdAt,
    updatedAt: order.updatedAt,
    itemCount:
      order.items.reduce(
        (total, item) =>
          total +
          Math.max(
            0,
            Number(item.quantity || 0),
          ),
        0,
      ),
    items: order.items.map(
      (item) => ({
        id: item.id,
        name:
          item.productTitleSnapshot,
        category:
          item.productCategorySnapshot,
        image:
          item.productImageSnapshot,
        quantity:
          Math.max(
            0,
            Number(item.quantity || 0),
          ),
        unitPrice:
          Math.max(
            0,
            Number(item.unitPrice || 0),
          ),
        lineTotal:
          Math.max(
            0,
            Number(item.lineTotal || 0),
          ),
      }),
    ),
  };
}

async function listCustomerOrders(
  req,
  res,
) {
  try {
    if (req.query.orderId !== undefined || req.query.page !== undefined) {
      const q=req.query;
      const owner={marketplaceCustomerId:req.marketplaceCustomer.id};
      const include={items:{orderBy:{createdAt:'asc'}}};
      const invalid=()=>res.status(400).json({message:'Invalid order filters.'});
      if(q.orderId!==undefined){
        if(typeof q.orderId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(q.orderId))return invalid();
        const order=await prisma.marketplaceRequest.findFirst({where:{...owner,id:q.orderId},include});
        return res.json({orders:order?[publicCustomerOrder(order)]:[]});
      }
      const groups={active:['REQUESTED','CONFIRMED','PREPARING','READY_FOR_PICKUP','OUT_FOR_DELIVERY','DELIVERY_FAILED'],completed:['COMPLETED'],cancelled:['REJECTED','CANCELLED']};
      const page=Number(q.page), size=Number(q.size||10), group=q.group||'all', sort=q.sort||'latest';
      if(typeof q.page!=='string'||!/^\d+$/.test(q.page)||!Number.isSafeInteger(page)||page<1||page>1000000||![10,20,50].includes(size)||!['all',...Object.keys(groups)].includes(group)||!['latest','oldest'].includes(sort)||typeof (q.search||'')!=='string'||(q.search||'').length>150)return invalid();
      const conditions=[]; const search=(q.search||'').trim();
      if(search){const contains={contains:search,mode:'insensitive'};conditions.push({OR:[{requestNumber:contains},{sellerNameSnapshot:contains},{items:{some:{productTitleSnapshot:contains}}}]});}
      const range=q.range||'all';
      if(!['all','30','90','365','custom'].includes(range))return invalid();
      const date={};
      if(range==='custom'){
        const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
        if(!day(q.from)||!day(q.to)||q.from>q.to)return invalid();
        date.gte=new Date(q.from+'T00:00:00+02:00'); date.lt=new Date(Date.parse(q.to+'T00:00:00+02:00')+86400000);
      }else if(range!=='all')date.gte=new Date(Date.now()-Number(range)*86400000);
      if(Object.keys(date).length)conditions.push({OR:[{submittedAt:date},{submittedAt:null,createdAt:date}]});
      const where={...owner,AND:conditions};
      const selected=group==='all'?where:{...where,status:{in:groups[group]}};
      const result=await prisma.$transaction(async tx=>{
        const [total,all,active,completed,cancelled]=await Promise.all([tx.marketplaceRequest.count({where:selected}),tx.marketplaceRequest.count({where}),...Object.values(groups).map(inList=>tx.marketplaceRequest.count({where:{...where,status:{in:inList}}}))]);
        const current=Math.min(page,Math.max(1,Math.ceil(total/size)));
        const direction=sort==='oldest'?'asc':'desc';
        const orders=await tx.marketplaceRequest.findMany({where:selected,include,orderBy:[{createdAt:direction},{id:direction}],skip:(current-1)*size,take:size});
        return {orders:orders.map(publicCustomerOrder),total,page:current,size,counts:{all,active,completed,cancelled}};
      },{isolationLevel:'RepeatableRead'});
      return res.json(result);
    }

    const orders =
      await prisma.marketplaceRequest.findMany({
        where: {
          marketplaceCustomerId:
            req.marketplaceCustomer.id,
        },
        orderBy: [
          {
            createdAt: "desc",
          },
        ],
        take: 50,
        include: {
          items: {
            orderBy: {
              createdAt: "asc",
            },
          },
        },
      });

    return res.json({
      orders:
        orders.map(
          publicCustomerOrder,
        ),
    });
  } catch (error) {
    console.error(
      "Marketplace customer orders error:",
      error,
    );

    return res.status(500).json({
      message:
        "We could not load your orders.",
      code:
        "MARKETPLACE_CUSTOMER_ORDERS_FAILED",
    });
  }
}

module.exports = {
  registerCustomer,
  loginCustomer,
  logoutCustomer,
  getCurrentCustomer,
  updateCustomerDetails,
  changeCustomerPassword,
  listCustomerOrders,
  publicCustomer,
  publicCustomerOrder,
  createCustomerSession,
  resolveCustomerMarket,
  normalizeCustomerPhone,
};
